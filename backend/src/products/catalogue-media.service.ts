import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { catalogueId } from '../common/id.js';
import type { Prisma } from '../generated/prisma/client.js';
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
import { toGalleryImageResponse } from './product-detail.mapper.js';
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

// Checkout also locks this row when decrementing stock. Read the gallery only
// after acquiring it so another writer cannot change the primary or count.
async function lockProduct(tx: Prisma.TransactionClient, productId: bigint) {
  const [product] = await tx.$queryRaw<{ image_url: string | null }[]>`
    SELECT image_url FROM public.products WHERE id = ${productId} FOR UPDATE`;
  if (!product) throw new NotFoundException('Product not found.');
  return product;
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
        await lockProduct(tx, productId);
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
            thumbWidth: processed.thumbWidth,
            cardWidth: processed.cardWidth,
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

      return toGalleryImageResponse(created);
    } catch (error) {
      await this.bestEffortRemove(uploadedKeys);
      throw error;
    }
  }

  async updateProductImage(
    productId: bigint,
    imageId: bigint,
    changes: {
      isPrimary?: true;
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
      await lockProduct(tx, productId);
      const target = await tx.productImage.findFirst({
        where: { id: imageId, productId },
      });
      if (!target) throw new NotFoundException('Product image not found.');

      const promote = changes.isPrimary === true && !target.isPrimary;
      if (promote) {
        await tx.productImage.updateMany({
          where: { productId, isPrimary: true },
          data: { isPrimary: false },
        });
      }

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

      if (promote) {
        await tx.product.update({
          where: { id: productId },
          data: { imageUrl: row.fullUrl },
        });
      }
      return row;
    });

    return toGalleryImageResponse(updated);
  }

  async deleteProductImage(
    productId: bigint,
    imageId: bigint,
  ): Promise<{ deletedId: number | string; productImageUrl: string | null }> {
    const result = await this.prisma.$transaction(async (tx) => {
      const product = await lockProduct(tx, productId);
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
        nextImageUrl = product.image_url;
      }

      // Checkout takes the same product lock before saving this URL. Once the
      // gallery row is gone no future checkout can acquire this photo.
      const snapshot = await tx.orderItem.findFirst({
        where: { productId, productImageUrl: target.fullUrl },
        select: { id: true },
      });
      const [thumb, card, full] = productVariantKeys(target.storageKey);
      return {
        unusedKeys: snapshot ? [thumb, card] : [thumb, card, full],
        productImageUrl: nextImageUrl,
      };
    });

    await this.bestEffortRemove(result.unusedKeys);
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
      select: { id: true },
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

      await this.replaceCategoryImage(categoryId, {
        imageUrl: fullUrl,
        imageCardUrl: cardUrl,
        imageCardWidth: processed.cardWidth,
        imageWidth: processed.width,
        imageStorageKey: storageKey,
      });

      return {
        categoryId: catalogueId(categoryId),
        image: fullUrl,
        imageVariants: {
          card: cardUrl,
          full: fullUrl,
          cardWidth: processed.cardWidth,
          fullWidth: processed.width,
        },
      };
    } catch (error) {
      await this.bestEffortRemove(uploadedKeys);
      throw error;
    }
  }

  async deleteCategoryImage(
    categoryId: bigint,
  ): Promise<CategoryImageResponse> {
    await this.replaceCategoryImage(categoryId, {
      imageUrl: null,
      imageCardUrl: null,
      imageCardWidth: null,
      imageWidth: null,
      imageStorageKey: null,
    });
    return { categoryId: catalogueId(categoryId), image: null };
  }

  private async replaceCategoryImage(
    categoryId: bigint,
    data: {
      imageUrl: string | null;
      imageCardUrl: string | null;
      imageCardWidth: number | null;
      imageWidth: number | null;
      imageStorageKey: string | null;
    },
  ) {
    const oldKey = await this.prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<
        { image_storage_key: string | null }[]
      >`
        SELECT image_storage_key FROM public.categories WHERE id = ${categoryId} FOR UPDATE`;
      if (!current) throw new NotFoundException('Category not found.');
      await tx.category.update({ where: { id: categoryId }, data });
      return current.image_storage_key;
    });
    if (oldKey) await this.bestEffortRemove(categoryVariantKeys(oldKey));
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
