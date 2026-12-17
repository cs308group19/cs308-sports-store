import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
  NotContains,
  ValidateIf,
} from 'class-validator';

export const MAX_ALT_TEXT_LENGTH = 200;

const supplied = (_object: unknown, value: unknown) => value !== undefined;
const given = (_object: unknown, value: unknown) =>
  value !== undefined && value !== null;

const trimmedOrNull = ({ value }: { value: unknown }) => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return text === '' ? null : text;
};

const optionalBoolean = ({ value }: { value: unknown }) => {
  if (value === undefined || value === '') return undefined;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return value;
};

/** Optional multipart text fields sent alongside POST /api/staff/products/:id/images. */
export class UploadProductImageDto {
  @Transform(trimmedOrNull)
  @ValidateIf(given)
  @IsString()
  @MaxLength(MAX_ALT_TEXT_LENGTH)
  @NotContains('\u0000', { message: '$property must not contain null bytes' })
  altText?: string | null;

  @Transform(optionalBoolean)
  @ValidateIf(supplied)
  @IsBoolean()
  isPrimary?: boolean;
}

/** Body of PATCH /api/staff/products/:id/images/:imageId. */
export class UpdateProductImageDto {
  @ValidateIf(supplied)
  @Equals(true, {
    message:
      'To change the primary image, set isPrimary to true on its replacement.',
  })
  isPrimary?: true;

  @ValidateIf(supplied)
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;

  @Transform(trimmedOrNull)
  @ValidateIf(given)
  @IsString()
  @MaxLength(MAX_ALT_TEXT_LENGTH)
  @NotContains('\u0000', { message: '$property must not contain null bytes' })
  altText?: string | null;
}
