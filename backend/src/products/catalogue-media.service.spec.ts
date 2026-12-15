import { BadRequestException, NotFoundException } from '@nestjs/common';
import sharp from 'sharp';
import { ImageProcessorService } from '../storage/image-processor.service.js';
import type { MediaObjectStore } from '../storage/media-object-store.js';
import {
  CatalogueMediaService,
  MAX_PRODUCT_IMAGES,
} from './catalogue-media.service.js';

async function sampleJpeg(width = 800, height = 800): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 30, g: 120, b: 200 },
    },
  })
    .jpeg()
    .toBuffer();
}

describe('CatalogueMediaService', () => {
  const processor = new ImageProcessorService();
  let put: ReturnType<typeof vi.fn>;
  let removeMany: ReturnType<typeof vi.fn>;
  let store: MediaObjectStore;

  const createHarness = () => {
    put = vi.fn().mockResolvedValue(undefined);
    removeMany = vi.fn().mockResolvedValue(undefined);
    store = {
      put,
      removeMany,
      publicUrl: (key: string) => `https://proj.supabase.co/storage/v1/object/public/catalogue-media/${key}`,
    } as unknown as MediaObjectStore;

    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ image_url: null }]),
      category: { update: vi.fn() },
      orderItem: { findFirst: vi.fn().mockResolvedValue(null) },
      productImage: {
        count: vi.fn(),
        updateMany: vi.fn(),
        create: vi.fn(),
        findFirst: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      product: {
        findUnique: vi.fn(),
        update: vi.fn(),
      },
    };
    const prisma = {
      product: { findUnique: vi.fn() },
      category: { findUnique: vi.fn(), update: tx.category.update },
      $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    const service = new CatalogueMediaService(
      prisma as never,
      processor,
      store,
    );
    return { service, prisma, tx };
  };

  it('processes and uploads thumb/card/full WebP variants and sets first photo as primary', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.product.findUnique.mockResolvedValue({
      id: 7n,
      _count: { images: 0 },
    });
    tx.productImage.count.mockResolvedValue(0);
    tx.productImage.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: 11n,
        ...data,
      }),
    );

    const created = await service.uploadProductImage(
      7n,
      {
        originalname: 'shoe.jpg',
        mimetype: 'image/jpeg',
        buffer: await sampleJpeg(),
      },
      { altText: 'Side view' },
    );

    expect(tx.$queryRaw).toHaveBeenCalledBefore(tx.productImage.count);
    expect(put).toHaveBeenCalledTimes(3);
    expect(created).toMatchObject({
      id: 11,
      isPrimary: true,
      altText: 'Side view',
      sortOrder: 0,
      width: 800,
      height: 800,
    });
    expect(created.thumbUrl).toMatch(/-thumb\.webp$/);
    expect(created.cardUrl).toMatch(/-card\.webp$/);
    expect(created.fullUrl).toMatch(/-full\.webp$/);
    expect(tx.product.update).toHaveBeenCalledWith({
      where: { id: 7n },
      data: { imageUrl: created.fullUrl },
    });
  });

  it('cleans up uploaded storage variants when the database transaction fails', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.product.findUnique.mockResolvedValue({
      id: 7n,
      _count: { images: 0 },
    });
    tx.productImage.count.mockRejectedValue(new Error('db write failed'));

    await expect(
      service.uploadProductImage(7n, {
        originalname: 'shoe.jpg',
        mimetype: 'image/jpeg',
        buffer: await sampleJpeg(),
      }),
    ).rejects.toThrow('db write failed');

    expect(removeMany).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.stringMatching(/^products\/7\/[0-9a-f]{32}-thumb\.webp$/),
        expect.stringMatching(/^products\/7\/[0-9a-f]{32}-card\.webp$/),
        expect.stringMatching(/^products\/7\/[0-9a-f]{32}-full\.webp$/),
      ]),
    );
  });

  it('rejects uploads beyond MAX_PRODUCT_IMAGES without touching storage', async () => {
    const { service, prisma } = createHarness();
    prisma.product.findUnique.mockResolvedValue({
      id: 7n,
      _count: { images: MAX_PRODUCT_IMAGES },
    });

    await expect(
      service.uploadProductImage(7n, {
        originalname: 'shoe.jpg',
        mimetype: 'image/jpeg',
        buffer: await sampleJpeg(),
      }),
    ).rejects.toThrow(BadRequestException);
    expect(put).not.toHaveBeenCalled();
  });

  it('sets products.image_url back to null when deleting the last image so built-in fallback applies', async () => {
    const { service, tx } = createHarness();
    const storageKey = `products/7/${'a'.repeat(32)}`;
    tx.productImage.findFirst
      .mockResolvedValueOnce({
        id: 11n,
        productId: 7n,
        storageKey,
        isPrimary: true,
      })
      .mockResolvedValueOnce(null);

    const res = await service.deleteProductImage(7n, 11n);

    expect(res).toEqual({ deletedId: 11, productImageUrl: null });
    expect(tx.product.update).toHaveBeenCalledWith({
      where: { id: 7n },
      data: { imageUrl: null },
    });
    expect(removeMany).toHaveBeenCalledWith([
      `${storageKey}-thumb.webp`,
      `${storageKey}-card.webp`,
      `${storageKey}-full.webp`,
    ]);
  });

  it('retains an order photo even after another image became primary', async () => {
    const { service, tx } = createHarness();
    const storageKey = `products/7/${'a'.repeat(32)}`;
    const fullUrl = store.publicUrl(`${storageKey}-full.webp`);
    tx.productImage.findFirst.mockResolvedValue({ storageKey, fullUrl, isPrimary: false });
    tx.orderItem.findFirst.mockResolvedValue({ id: 5n });

    await service.deleteProductImage(7n, 11n);
    expect(tx.orderItem.findFirst).toHaveBeenCalledWith({
      where: { productId: 7n, productImageUrl: fullUrl },
      select: { id: true },
    });
    expect(removeMany).toHaveBeenCalledWith([
      `${storageKey}-thumb.webp`,
      `${storageKey}-card.webp`,
    ]);
  });

  it('promotes the next image when deleting the primary photo', async () => {
    const { service, tx } = createHarness();
    const storageKey = `products/7/${'b'.repeat(32)}`;
    tx.productImage.findFirst
      .mockResolvedValueOnce({
        id: 11n,
        productId: 7n,
        storageKey,
        isPrimary: true,
      })
      .mockResolvedValueOnce({
        id: 12n,
        fullUrl: 'https://proj.supabase.co/next-full.webp',
      });

    const res = await service.deleteProductImage(7n, 11n);

    expect(res).toEqual({
      deletedId: 11,
      productImageUrl: 'https://proj.supabase.co/next-full.webp',
    });
    expect(tx.productImage.update).toHaveBeenCalledWith({
      where: { id: 12n },
      data: { isPrimary: true },
    });
  });

  it('replaces a category photo and deletes the previous storage objects', async () => {
    const { service, prisma, tx } = createHarness();
    const oldKey = `categories/2/${'c'.repeat(32)}`;
    prisma.category.findUnique.mockResolvedValue({
      id: 2n,
      imageStorageKey: oldKey,
    });
    tx.$queryRaw.mockResolvedValue([{ image_storage_key: oldKey }]);

    const res = await service.uploadCategoryImage(2n, {
      originalname: 'running.jpg',
      mimetype: 'image/jpeg',
      buffer: await sampleJpeg(1600, 1067),
    });

    expect(put).toHaveBeenCalledTimes(2);
    expect(res.categoryId).toBe(2);
    expect(res.image).toMatch(/-full\.webp$/);
    expect(res.imageVariants?.card).toMatch(/-card\.webp$/);
    expect(removeMany).toHaveBeenCalledWith([
      `${oldKey}-card.webp`,
      `${oldKey}-full.webp`,
    ]);
  });

  it('clears a category photo back to null so built-in fallback applies', async () => {
    const { service, prisma, tx } = createHarness();
    const oldKey = `categories/2/${'d'.repeat(32)}`;
    prisma.category.findUnique.mockResolvedValue({
      id: 2n,
      imageStorageKey: oldKey,
    });
    tx.$queryRaw.mockResolvedValue([{ image_storage_key: oldKey }]);

    const res = await service.deleteCategoryImage(2n);

    expect(res).toEqual({ categoryId: 2, image: null });
    expect(prisma.category.update).toHaveBeenCalledWith({
      where: { id: 2n },
      data: { imageUrl: null, imageCardUrl: null, imageStorageKey: null, imageWidth: null, imageCardWidth: null },
    });
    expect(removeMany).toHaveBeenCalledWith([
      `${oldKey}-card.webp`,
      `${oldKey}-full.webp`,
    ]);
  });

  it('throws 404 for unknown products or categories', async () => {
    const { service, prisma, tx } = createHarness();
    prisma.product.findUnique.mockResolvedValue(null);
    tx.$queryRaw.mockResolvedValue([]);

    await expect(
      service.uploadProductImage(999n, undefined),
    ).rejects.toThrow(NotFoundException);
    await expect(service.deleteCategoryImage(999n)).rejects.toThrow(
      NotFoundException,
    );
  });
});
