import {
  applyDecorators,
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  PayloadTooLargeException,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { catchError, type Observable, throwError } from 'rxjs';
import {
  CATALOGUE_IMAGE_TOO_LARGE,
  MAX_CATALOGUE_IMAGE_BYTES,
} from '../storage/file-validation.js';

export const CATALOGUE_FILE_FIELD = 'file';

export function explainCatalogueUploadError(error: unknown): unknown {
  const cause = (
    error as { cause?: { name?: string; code?: string; field?: string } }
  )?.cause;
  if (cause?.name !== 'MulterError') return error;
  if (cause.code === 'LIMIT_FILE_SIZE') {
    return new PayloadTooLargeException(
      `The image is too large. ${CATALOGUE_IMAGE_TOO_LARGE}`,
    );
  }
  if (cause.code === 'LIMIT_FILE_COUNT') {
    return new BadRequestException('Upload one image at a time.');
  }
  return new BadRequestException(
    `That upload could not be read. Send the image as "${CATALOGUE_FILE_FIELD}".`,
  );
}

@Injectable()
export class CatalogueUploadErrors implements NestInterceptor {
  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return next
      .handle()
      .pipe(
        catchError((error) =>
          throwError(() => explainCatalogueUploadError(error)),
        ),
      );
  }
}

/**
 * Accepts a single multipart image upload under field "file", capped at 5 MB in memory.
 * Runs after global auth & @Roles(product_manager) guards so unauthorized callers are rejected
 * before Multer buffers any bytes.
 */
export function AcceptsCatalogueImage() {
  return applyDecorators(
    UseInterceptors(
      CatalogueUploadErrors,
      FileInterceptor(CATALOGUE_FILE_FIELD, {
        limits: {
          files: 1,
          fileSize: MAX_CATALOGUE_IMAGE_BYTES,
          fields: 3,
          fieldSize: 1024,
          parts: 6,
        },
        defParamCharset: 'utf8',
      }),
    ),
  );
}
