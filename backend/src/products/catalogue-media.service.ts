import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { catalogueId } from '../common/id.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  checkCatalogueImage,
  type UploadedPart,
} from '../storage/file-validation.js';
import { ImageProcessorService } from '../storage/image-processor.service.js';
import {
  DEFAULT_MEDIA_CACHE_SECONDS,
  MediaObjectStore,
} from '../storage/media-object-store.js';
import type {
  CategoryImageResponse,
  ProductGalleryImageResponse,
} from './product-detail.types.js';

export const MAX_PRODUCT_IMAGES = 10;

export function productVariantKeys(storageKey: string): string[] {
  return [
    `${storageKey}-thumb.webp`,
    `${storageKey}-card.webp`,
    `${storageKey}-full.webp`,
  ];
}

export function categoryVariantKeys(storageKey: string): string[] {
  return [`${storageKey}-card.webp`, `${storageKey}-full.webp`];
}

function toGalleryImage(row: {
  id: bigint;
  thumbUrl: string;
  cardUrl: string;
  fullUrl: string;
  altText: string | null;
  sortOrder: number;
  isPrimary: boolean;
  width: number;
  height: number;
  sizeBytes: number;
}): ProductGalleryImageResponse {
  return {
    id: catalogueId(row.id),
    thumbUrl: row.thumbUrl,
    cardUrl: row.cardUrl,
    fullUrl: row.fullUrl,
    altText: row.altText,
    sortOrder: row.sortOrder,
    isPrimary: row.isPrimary,
    width: row.width,
    height: row.height,
    sizeBytes: row.sizeBytes,
  };
}

/**
 * Handles product and category photo uploads, WebP variant generation, gallery ordering,
 * primary-photo sync to products.image_url, and orphan-safe storage cleanup.
 */
@Injectable()
export class CatalogueMediaService {
  private readonly logger = new Logger(CatalogueMediaService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ImageProcessorService)
    private readonly processor: ImageProcessorService,
    @Inject(MediaObjectStore) private readonly store: MediaObjectStore,
  ) {}

  async uploadProductImage(
    productId: bigint,
    file: UploadedPart | undefined,
    options: { altText?: string | null; isPrimary?: boolean } = {},
  ): Promise<ProductGalleryImageResponse> {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: {
        id: true,
        _count: { select: { images: true } },
      },
    });
    if (!product) throw new NotFoundException('Product not found.');
    if (product._count.images >= MAX_PRODUCT_IMAGES) {
      throw new BadRequestException(
        `A product can have at most ${MAX_PRODUCT_IMAGES} images.`,
      );
    }

    const checked = checkCatalogueImage(file);
    const processed = await this.processor.processProductImage(checked.data);
    const storageKey = `products/${productId}/${randomBytes(16).toString('hex')}`;
    const [thumbKey, cardKey, fullKey] = productVariantKeys(storageKey);

    const uploadedKeys: string[] = [];
    try {
      for (const [key, data] of [
        [thumbKey, processed.thumb],
        [cardKey, processed.card],
        [fullKey, processed.full],
      ] as const) {
        await this.store.put(
          key,
          data,
          'image/webp',
          DEFAULT_MEDIA_CACHE_SECONDS,
        );
        uploadedKeys.push(key);
      }

      const thumbUrl = this.store.publicUrl(thumbKey);
      const cardUrl = this.store.publicUrl(cardKey);
      const fullUrl = this.store.publicUrl(fullKey);

      const created = await this.prisma.$transaction(async (tx) => {
        const existingCount = await tx.productImage.count({
          where: { productId },
        });
        if (existingCount >= MAX_PRODUCT_IMAGES) {
          throw new BadRequestException(
            `A product can have at most ${MAX_PRODUCT_IMAGES} images.`,
          );
        }
        const makePrimary = existingCount === 0 || options.isPrimary === true;
        if (makePrimary && existingCount > 0) {
          await tx.productImage.updateMany({
            where: { productId, isPrimary: true },
            data: { isPrimary: false },
          });
        }
        const row = await tx.productImage.create({
          data: {
            productId,
            storageKey,
            thumbUrl,
            cardUrl,
            fullUrl,
            altText: options.altText ?? null,
            sortOrder: existingCount,
            isPrimary: makePrimary,
            width: processed.width,
            height: processed.height,
            sizeBytes: processed.sizeBytes,
          },
        });
        if (makePrimary) {
          await tx.product.update({
            where: { id: productId },
            data: { imageUrl: fullUrl },
          });
        }
        return row;
      });

      return toGalleryImage(created);
    } catch (error) {
      await this.bestEffortRemove(uploadedKeys);
      throw error;
    }
  }

  async updateProductImage(
    productId: bigint,
    imageId: bigint,
    changes: {
      isPrimary?: boolean;
      sortOrder?: number;
      altText?: string | null;
    },
  ): Promise<ProductGalleryImageResponse> {
    if (
      changes.isPrimary === undefined &&
      changes.sortOrder === undefined &&
      changes.altText === undefined
    ) {
      throw new BadRequestException('Provide at least one field to update.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const target = await tx.productImage.findFirst({
        where: { id: imageId, productId },
      });
      if (!target) throw new NotFoundException('Product image not found.');

      if (changes.isPrimary === true && !target.isPrimary) {
        await tx.productImage.updateMany({
          where: { productId, isPrimary: true },
          data: { isPrimary: false },
        });
      }

      const nextPrimary =
        changes.isPrimary === true ? true : target.isPrimary;

      const row = await tx.productImage.update({
        where: { id: imageId },
        data: {
          ...(changes.sortOrder !== undefined
            ? { sortOrder: changes.sortOrder }
            : {}),
          ...(changes.altText !== undefined
            ? { altText: changes.altText }
            : {}),
          ...(changes.isPrimary === true ? { isPrimary: true } : {}),
        },
      });

      if (nextPrimary) {
        await tx.product.update({
          where: { id: productId },
          data: { imageUrl: row.fullUrl },
        });
      }
      return row;
    });

    return toGalleryImage(updated);
  }

  async deleteProductImage(
    productId: bigint,
    imageId: bigint,
  ): Promise<{ deletedId: number | string; productImageUrl: string | null }> {
    const result = await this.prisma.$transaction(async (tx) => {
      const target = await tx.productImage.findFirst({
        where: { id: imageId, productId },
      });
      if (!target) throw new NotFoundException('Product image not found.');

      await tx.productImage.delete({ where: { id: imageId } });

      let nextImageUrl: string | null = null;
      if (target.isPrimary) {
        const replacement = await tx.productImage.findFirst({
          where: { productId },
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        });
        if (replacement) {
          await tx.productImage.update({
            where: { id: replacement.id },
            data: { isPrimary: true },
          });
          nextImageUrl = replacement.fullUrl;
        }
        await tx.product.update({
          where: { id: productId },
          data: { imageUrl: nextImageUrl },
        });
      } else {
        const currentProduct = await tx.product.findUnique({
          where: { id: productId },
          select: { imageUrl: true },
        });
        nextImageUrl = currentProduct?.imageUrl ?? null;
      }

      return {
        storageKey: target.storageKey,
        productImageUrl: nextImageUrl,
      };
    });

    await this.bestEffortRemove(productVariantKeys(result.storageKey));
    return {
      deletedId: catalogueId(imageId),
      productImageUrl: result.productImageUrl,
    };
  }

  async uploadCategoryImage(
    categoryId: bigint,
    file: UploadedPart | undefined,
  ): Promise<CategoryImageResponse> {
    const existing = await this.prisma.category.findUnique({
      where: { id: categoryId },
      select: { id: true, imageStorageKey: true },
    });
    if (!existing) throw new NotFoundException('Category not found.');

    const checked = checkCatalogueImage(file);
    const processed = await this.processor.processCategoryImage(checked.data);
    const storageKey = `categories/${categoryId}/${randomBytes(16).toString('hex')}`;
    const [cardKey, fullKey] = categoryVariantKeys(storageKey);

    const uploadedKeys: string[] = [];
    try {
      for (const [key, data] of [
        [cardKey, processed.card],
        [fullKey, processed.full],
      ] as const) {
        await this.store.put(
          key,
          data,
          'image/webp',
          DEFAULT_MEDIA_CACHE_SECONDS,
        );
        uploadedKeys.push(key);
      }

      const cardUrl = this.store.publicUrl(cardKey);
      const fullUrl = this.store.publicUrl(fullKey);

      await this.prisma.category.update({
        where: { id: categoryId },
        data: {
          imageUrl: fullUrl,
          imageCardUrl: cardUrl,
          imageStorageKey: storageKey,
        },
      });

      if (existing.imageStorageKey) {
        await this.bestEffortRemove(
          categoryVariantKeys(existing.imageStorageKey),
        );
      }

      return {
        categoryId: catalogueId(categoryId),
        image: fullUrl,
        imageVariants: { card: cardUrl, full: fullUrl },
      };
    } catch (error) {
      await this.bestEffortRemove(uploadedKeys);
      throw error;
    }
  }

  async deleteCategoryImage(
    categoryId: bigint,
  ): Promise<CategoryImageResponse> {
    const existing = await this.prisma.category.findUnique({
      where: { id: categoryId },
      select: { id: true, imageStorageKey: true },
    });
    if (!existing) throw new NotFoundException('Category not found.');

    await this.prisma.category.update({
      where: { id: categoryId },
      data: {
        imageUrl: null,
        imageCardUrl: null,
        imageStorageKey: null,
      },
    });

    if (existing.imageStorageKey) {
      await this.bestEffortRemove(
        categoryVariantKeys(existing.imageStorageKey),
      );
    }

    return {
      categoryId: catalogueId(categoryId),
      image: null,
    };
  }

  private async bestEffortRemove(keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    try {
      await this.store.removeMany(keys);
    } catch (error) {
      this.logger.warn(
        `Could not remove unused catalogue media keys: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }
}
