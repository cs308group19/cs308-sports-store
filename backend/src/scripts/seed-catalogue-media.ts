import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { PrismaService } from '../prisma/prisma.service.js';
import { CatalogueMediaService } from '../products/catalogue-media.service.js';

export interface SeedCatalogueMediaResult {
  productsUploaded: number;
  productsSkipped: number;
  categoriesUploaded: number;
  categoriesSkipped: number;
}

/**
 * Optional, idempotent helper that uploads the built-in product and category WebP assets into
 * the active MediaObjectStore ONLY for rows whose image_url is currently NULL. Existing uploaded
 * photos are never overwritten, and built-in frontend assets remain the fallback when image_url
 * is empty.
 *
 *   npm run storage:seed-catalogue
 */
async function main(): Promise<SeedCatalogueMediaResult> {
  // Load the app here, not at the top: importing AppModule validates the environment,
  // which would make importing this file (for example in a test) need a backend/.env.
  const { AppModule } = await import('../app.module.js');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const result: SeedCatalogueMediaResult = {
    productsUploaded: 0,
    productsSkipped: 0,
    categoriesUploaded: 0,
    categoriesSkipped: 0,
  };
  try {
    const prisma = app.get(PrismaService);
    const media = app.get(CatalogueMediaService);
    const catalogueDir = resolve(
      import.meta.dirname,
      '../../../frontend/src/assets/catalogue',
    );
    const publicImagesDir = resolve(
      import.meta.dirname,
      '../../../frontend/public/images',
    );

    const products = await prisma.product.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, model: true, name: true, imageUrl: true },
    });
    for (const product of products) {
      if (product.imageUrl) {
        result.productsSkipped++;
        continue;
      }
      const fileName = `${product.model}.webp`;
      let buffer: Buffer;
      try {
        buffer = await readFile(resolve(catalogueDir, fileName));
      } catch {
        result.productsSkipped++;
        continue;
      }
      await media.uploadProductImage(
        product.id,
        { originalname: fileName, mimetype: 'image/webp', buffer },
        { altText: product.name, isPrimary: true },
      );
      result.productsUploaded++;
    }

    const categories = await prisma.category.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, slug: true, imageUrl: true },
    });
    for (const category of categories) {
      if (category.imageUrl) {
        result.categoriesSkipped++;
        continue;
      }
      const fileName = `category-${category.slug}.webp`;
      let buffer: Buffer;
      try {
        buffer = await readFile(resolve(publicImagesDir, fileName));
      } catch {
        result.categoriesSkipped++;
        continue;
      }
      await media.uploadCategoryImage(category.id, {
        originalname: fileName,
        mimetype: 'image/webp',
        buffer,
      });
      result.categoriesUploaded++;
    }

    console.log(
      `products uploaded: ${result.productsUploaded} (skipped: ${result.productsSkipped}), categories uploaded: ${result.categoriesUploaded} (skipped: ${result.categoriesSkipped})`,
    );
    return result;
  } finally {
    await app.close();
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));

if (isEntrypoint) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
