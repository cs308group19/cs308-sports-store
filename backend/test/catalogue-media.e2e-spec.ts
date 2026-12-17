import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { JWKS } from '../src/auth/jwks.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  LocalMediaObjectStore,
  MediaObjectStore,
} from '../src/storage/media-object-store.js';
import { SupabaseAdminService } from '../src/supabase/supabase-admin.service.js';
import { createTestJwt } from './helpers/jwt.js';

describe('Catalogue media upload & serving (e2e)', () => {
  let app: INestApplication;
  let jwt: Awaited<ReturnType<typeof createTestJwt>>;
  let mediaDir: string;
  let validPng: Buffer;

  let productImages: Array<{
    id: bigint;
    productId: bigint;
    storageKey: string;
    thumbUrl: string;
    cardUrl: string;
    fullUrl: string;
    altText: string | null;
    sortOrder: number;
    isPrimary: boolean;
    width: number;
    height: number;
    sizeBytes: number;
  }>;
  let productImageUrl: string | null;
  let categoryImage: {
    imageUrl: string | null;
    imageCardUrl: string | null;
    imageStorageKey: string | null;
  };
  let nextImageId: bigint;

  const profiles: Record<string, { id: string; role: string; email: string; fullName: string }> = {
    pm: { id: 'pm', role: 'product_manager', email: 'pm@rally.store', fullName: 'Pat PM' },
    customer: { id: 'customer', role: 'customer', email: 'c@rally.store', fullName: 'Jamie' },
    sales: { id: 'sales', role: 'sales_manager', email: 's@rally.store', fullName: 'Sal' },
  };

  const tx = {
    orderItem: { findFirst: async () => null },
    $queryRaw: async (query: TemplateStringsArray) =>
      query[0].includes('categories')
        ? [{ image_storage_key: categoryImage.imageStorageKey }]
        : [{ image_url: productImageUrl }],
    category: {
      update: async ({ data }: { data: typeof categoryImage }) => {
        categoryImage = { ...data };
      },
    },
    productImage: {
      count: async ({ where }: { where: { productId: bigint } }) =>
        productImages.filter((i) => i.productId === where.productId).length,
      updateMany: async ({
        where,
        data,
      }: {
        where: { productId: bigint; isPrimary?: boolean };
        data: { isPrimary: boolean };
      }) => {
        for (const item of productImages) {
          if (
            item.productId === where.productId &&
            (where.isPrimary === undefined || item.isPrimary === where.isPrimary)
          ) {
            item.isPrimary = data.isPrimary;
          }
        }
        return { count: 1 };
      },
      create: async ({ data }: { data: Omit<(typeof productImages)[number], 'id'> }) => {
        const row = { id: nextImageId++, ...data };
        productImages.push(row);
        return row;
      },
      findFirst: async ({
        where,
      }: {
        where: { id?: bigint; productId: bigint };
      }) => {
        const matches = productImages
          .filter(
            (i) =>
              i.productId === where.productId &&
              (where.id === undefined || i.id === where.id),
          )
          .sort((a, b) => a.sortOrder - b.sortOrder || Number(a.id - b.id));
        return matches[0] ?? null;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: bigint };
        data: Partial<(typeof productImages)[number]>;
      }) => {
        const found = productImages.find((i) => i.id === where.id)!;
        Object.assign(found, data);
        return found;
      },
      delete: async ({ where }: { where: { id: bigint } }) => {
        productImages = productImages.filter((i) => i.id !== where.id);
      },
    },
    product: {
      findUnique: async ({ where }: { where: { id: bigint } }) =>
        where.id === 1n ? { id: 1n, imageUrl: productImageUrl } : null,
      update: async ({
        data,
      }: {
        where: { id: bigint };
        data: { imageUrl: string | null };
      }) => {
        productImageUrl = data.imageUrl;
      },
    },
  };

  const prisma = {
    profile: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        profiles[where.id] ?? null,
    },
    product: {
      findUnique: async ({ where }: { where: { id: bigint } }) =>
        where.id === 1n
          ? { id: 1n, _count: { images: productImages.length } }
          : null,
    },
    category: {
      findUnique: async ({ where }: { where: { id: bigint } }) =>
        where.id === 2n ? { id: 2n, ...categoryImage } : null,
    },
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
    onModuleInit: () => undefined,
    onModuleDestroy: () => undefined,
  };

  beforeAll(async () => {
    validPng = await sharp({
      create: {
        width: 900,
        height: 900,
        channels: 3,
        background: { r: 2, g: 151, b: 222 },
      },
    })
      .png()
      .toBuffer();

    mediaDir = mkdtempSync(join(tmpdir(), 'rally-catalogue-e2e-'));
    jwt = await createTestJwt();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(JWKS)
      .useValue(jwt.jwks)
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(SupabaseAdminService)
      .useValue({ auth: {}, storage: {} })
      .overrideProvider(MediaObjectStore)
      .useValue(new LocalMediaObjectStore(mediaDir))
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    rmSync(mediaDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    productImages = [];
    productImageUrl = null;
    categoryImage = { imageUrl: null, imageCardUrl: null, imageStorageKey: null };
    nextImageId = 1n;
  });

  const auth = async (sub: string) =>
    `Bearer ${await jwt.sign({ sub })}`;

  it('rejects guests (401) and non-product-managers (403) before processing uploads', async () => {
    await request(app.getHttpServer())
      .post('/api/staff/products/1/images')
      .attach('file', validPng, { filename: 'shoe.png', contentType: 'image/png' })
      .expect(401);

    for (const role of ['customer', 'sales']) {
      await request(app.getHttpServer())
        .post('/api/staff/products/1/images')
        .set('Authorization', await auth(role))
        .attach('file', validPng, { filename: 'shoe.png', contentType: 'image/png' })
        .expect(403);
    }
  });

  it('refuses SVG/HTML disguised as PNG (400) and files larger than 5 MB (413)', async () => {
    const pm = await auth('pm');

    await request(app.getHttpServer())
      .post('/api/staff/products/1/images')
      .set('Authorization', pm)
      .attach('file', Buffer.from('<svg><script>alert(1)</script></svg>'), {
        filename: 'fake.png',
        contentType: 'image/png',
      })
      .expect(400);

    const overLimit = Buffer.alloc(5 * 1024 * 1024 + 1);
    validPng.subarray(0, 8).copy(overLimit);
    await request(app.getHttpServer())
      .post('/api/staff/products/1/images')
      .set('Authorization', pm)
      .attach('file', overLimit, {
        filename: 'huge.png',
        contentType: 'image/png',
      })
      .expect(413);
  });

  it('uploads, serves immutable WebP variants via /api/media, and restores null fallback on delete', async () => {
    const pm = await auth('pm');

    const uploadRes = await request(app.getHttpServer())
      .post('/api/staff/products/1/images')
      .set('Authorization', pm)
      .field('altText', 'Front angle')
      .attach('file', validPng, {
        filename: 'shoe.png',
        contentType: 'image/png',
      })
      .expect(201);

    expect(uploadRes.body).toMatchObject({
      id: 1,
      altText: 'Front angle',
      isPrimary: true,
    });
    expect(productImageUrl).toBe(uploadRes.body.fullUrl);

    // Public serving of processed WebP variant with immutable cache header.
    const served = await request(app.getHttpServer())
      .get(uploadRes.body.cardUrl)
      .expect(200);
    expect(served.headers['content-type']).toContain('image/webp');
    expect(served.headers['cache-control']).toBe(
      'public, max-age=31536000, immutable',
    );
    expect(served.headers['x-content-type-options']).toBe('nosniff');

    // Deleting the sole uploaded photo resets products.image_url to null (built-in fallback).
    const deleted = await request(app.getHttpServer())
      .delete('/api/staff/products/1/images/1')
      .set('Authorization', pm)
      .expect(200);
    expect(deleted.body).toEqual({ deletedId: 1, productImageUrl: null });
    expect(productImageUrl).toBeNull();

    // Deleted file returns 404.
    await request(app.getHttpServer()).get(uploadRes.body.cardUrl).expect(404);
  });

  it.each([{ sortOrder: null }, { isPrimary: null }, { isPrimary: false }])(
    'rejects invalid gallery changes %j before a lookup',
    async (changes) => {
      await request(app.getHttpServer())
        .patch('/api/staff/products/1/images/1')
        .set('Authorization', await auth('pm'))
        .send(changes)
        .expect(400);
    },
  );

  it('uploads and deletes a category photo for product managers', async () => {
    const pm = await auth('pm');

    const res = await request(app.getHttpServer())
      .post('/api/staff/categories/2/image')
      .set('Authorization', pm)
      .attach('file', validPng, {
        filename: 'running.png',
        contentType: 'image/png',
      })
      .expect(201);

    expect(res.body.categoryId).toBe(2);
    expect(res.body.image).toMatch(/^\/api\/media\/categories\/2\/[0-9a-f]{32}-full\.webp$/);

    const cleared = await request(app.getHttpServer())
      .delete('/api/staff/categories/2/image')
      .set('Authorization', pm)
      .expect(200);
    expect(cleared.body).toEqual({ categoryId: 2, image: null });
    expect(categoryImage.imageUrl).toBeNull();
  });
});
