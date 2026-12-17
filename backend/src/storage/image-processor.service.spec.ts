import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
import { ImageProcessorService } from './image-processor.service.js';

describe('ImageProcessorService', () => {
  const processor = new ImageProcessorService();

  it('converts a product image to thumb, card and full WebP variants and strips EXIF', async () => {
    const raw = await sharp({
      create: {
        width: 1600,
        height: 1600,
        channels: 3,
        background: { r: 20, g: 120, b: 220 },
      },
    })
      .withMetadata({ exif: { IFD0: { Artist: 'Private Camera EXIF' } } })
      .jpeg()
      .toBuffer();

    const processed = await processor.processProductImage(raw);

    const thumbMeta = await sharp(processed.thumb).metadata();
    const cardMeta = await sharp(processed.card).metadata();
    const fullMeta = await sharp(processed.full).metadata();

    expect(thumbMeta).toMatchObject({
      format: 'webp',
      width: 300,
      height: 300,
    });
    expect(cardMeta).toMatchObject({ format: 'webp', width: 600, height: 600 });
    expect(fullMeta).toMatchObject({
      format: 'webp',
      width: 1200,
      height: 1200,
    });
    expect(fullMeta.exif).toBeUndefined();
    expect(processed.width).toBe(1200);
    expect(processed.height).toBe(1200);
    expect(processed.sizeBytes).toBe(processed.full.length);
  });

  it('reports actual widths after EXIF orientation and proportional resizing', async () => {
    const input = await sharp({
      create: { width: 1600, height: 800, channels: 3, background: '#345' },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const image = await processor.processProductImage(input);
    const widths = await Promise.all(
      [image.thumb, image.card, image.full].map(
        async (bytes) => (await sharp(bytes).metadata()).width,
      ),
    );
    expect(widths).toEqual([150, 300, 600]);
    expect([image.thumbWidth, image.cardWidth, image.width]).toEqual(widths);
  });

  it('does not upscale small product images', async () => {
    const small = await sharp({
      create: {
        width: 200,
        height: 150,
        channels: 3,
        background: { r: 255, g: 100, b: 50 },
      },
    })
      .png()
      .toBuffer();

    const processed = await processor.processProductImage(small);
    const fullMeta = await sharp(processed.full).metadata();
    expect(fullMeta).toMatchObject({ format: 'webp', width: 200, height: 150 });
  });

  it('produces 800x533 card and 1600x1067 full WebP variants for categories', async () => {
    const wide = await sharp({
      create: {
        width: 1800,
        height: 1200,
        channels: 3,
        background: { r: 10, g: 40, b: 90 },
      },
    })
      .jpeg()
      .toBuffer();

    const processed = await processor.processCategoryImage(wide);
    const cardMeta = await sharp(processed.card).metadata();
    const fullMeta = await sharp(processed.full).metadata();

    expect(cardMeta).toMatchObject({ format: 'webp', width: 800, height: 533 });
    expect(fullMeta).toMatchObject({
      format: 'webp',
      width: 1600,
      height: 1067,
    });
  });

  it('rejects corrupt image bytes with 400 BadRequestException', async () => {
    const brokenJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01]);
    await expect(processor.processProductImage(brokenJpeg)).rejects.toThrow(
      BadRequestException,
    );
    await expect(processor.processCategoryImage(brokenJpeg)).rejects.toThrow(
      BadRequestException,
    );
  });
});
