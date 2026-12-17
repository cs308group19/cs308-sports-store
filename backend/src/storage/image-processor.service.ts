import { BadRequestException, Injectable } from '@nestjs/common';
import sharp from 'sharp';

/** Rejects decompression bombs (e.g. a 100 MP image packed into a few kilobytes). */
export const MAX_INPUT_PIXELS = 25_000_000;

export interface ProcessedProductImages {
  thumb: Buffer;
  thumbWidth: number;
  card: Buffer;
  cardWidth: number;
  full: Buffer;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface ProcessedCategoryImages {
  card: Buffer;
  cardWidth: number;
  full: Buffer;
  width: number;
}

/**
 * Decodes, auto-orients, strips EXIF metadata, and encodes responsive WebP variants using sharp.
 * Runs strictly on the backend after magic-byte and size checks.
 */
@Injectable()
export class ImageProcessorService {
  async processProductImage(input: Buffer): Promise<ProcessedProductImages> {
    try {
      const original = sharp(input, {
        limitInputPixels: MAX_INPUT_PIXELS,
        failOn: 'error',
      }).rotate();

      const [thumb, card, fullResult] = await Promise.all([
        original
          .clone()
          .resize(300, 300, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 80 })
          .toBuffer({ resolveWithObject: true }),
        original
          .clone()
          .resize(600, 600, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 82 })
          .toBuffer({ resolveWithObject: true }),
        original
          .clone()
          .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 85 })
          .toBuffer({ resolveWithObject: true }),
      ]);

      return {
        thumb: thumb.data,
        thumbWidth: thumb.info.width,
        card: card.data,
        cardWidth: card.info.width,
        full: fullResult.data,
        width: fullResult.info.width,
        height: fullResult.info.height,
        sizeBytes: fullResult.data.length,
      };
    } catch {
      throw new BadRequestException(
        'The uploaded image could not be decoded. Upload a valid JPG, PNG or WebP image.',
      );
    }
  }

  async processCategoryImage(input: Buffer): Promise<ProcessedCategoryImages> {
    try {
      const original = sharp(input, {
        limitInputPixels: MAX_INPUT_PIXELS,
        failOn: 'error',
      }).rotate();

      const [card, full] = await Promise.all([
        original
          .clone()
          .resize(800, 533, { fit: 'cover', withoutEnlargement: true })
          .webp({ quality: 82 })
          .toBuffer({ resolveWithObject: true }),
        original
          .clone()
          .resize(1600, 1067, { fit: 'cover', withoutEnlargement: true })
          .webp({ quality: 84 })
          .toBuffer({ resolveWithObject: true }),
      ]);

      return {
        card: card.data,
        cardWidth: card.info.width,
        full: full.data,
        width: full.info.width,
      };
    } catch {
      throw new BadRequestException(
        'The uploaded image could not be decoded. Upload a valid JPG, PNG or WebP image.',
      );
    }
  }
}
