import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  NotEquals,
} from 'class-validator';
import { WarrantyStatus } from '../generated/prisma/enums.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** An empty optional text field means "not given". */
const trimToUndefined = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
};

/** Ids are sent as numbers or strings; both become a string of digits. */
const idToString = ({ value }: { value: unknown }) =>
  typeof value === 'number' ? String(value) : value;

/** numeric(12, 2) holds at most 9 999 999 999.99. */
const MAX_MONEY = 9_999_999_999.99;
/** Large enough for any real shop, small enough to stay far from the integer column's limit. */
export const MAX_STOCK = 1_000_000;

const MONEY = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };

/** SCRUM-36. Every property the course brief lists for a product; only the cost is optional. */
export class CreateProductDto {
  /** The product ID the store uses (for example RLY-P-0009). */
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Product ID is required.' })
  @MaxLength(64)
  sku!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Name is required.' })
  @MaxLength(200)
  name!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Model is required.' })
  @MaxLength(100)
  model!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Serial number is required.' })
  @MaxLength(100)
  serialNumber!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Description is required.' })
  @MaxLength(5000)
  description!: string;

  @Transform(idToString)
  @IsString()
  @Matches(/^[1-9]\d{0,18}$/, { message: 'Choose a category.' })
  categoryId!: string;

  @IsInt({ message: 'Stock must be a whole number.' })
  @Min(0, { message: 'Stock cannot be below 0.' })
  @Max(MAX_STOCK)
  stock!: number;

  @IsNumber(MONEY, { message: 'Price must be a number with at most two decimals.' })
  @Min(0, { message: 'Price cannot be negative.' })
  @Max(MAX_MONEY)
  price!: number;

  @IsOptional()
  @IsNumber(MONEY, { message: 'Cost must be a number with at most two decimals.' })
  @Min(0, { message: 'Cost cannot be negative.' })
  @Max(MAX_MONEY)
  cost?: number;

  @IsIn(Object.values(WarrantyStatus), {
    message: 'Warranty status must be active, expired or not_applicable.',
  })
  warrantyStatus!: WarrantyStatus;

  @Transform(trimToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  warrantyTerm?: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Distributor is required.' })
  @MaxLength(200)
  distributor!: string;

  @Transform(trimToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(/^(https:\/\/|\/)/, {
    message: 'Image URL must start with https:// or /.',
  })
  imageUrl?: string;
}

/** SCRUM-37. A positive change adds stock, a negative one takes it away. */
export class ChangeStockDto {
  @IsInt({ message: 'Change must be a whole number.' })
  @NotEquals(0, { message: 'Change cannot be 0.' })
  @Min(-MAX_STOCK)
  @Max(MAX_STOCK)
  change!: number;
}

/** SCRUM-36. The slug is made from the name. */
export class CreateCategoryDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Category name is required.' })
  name!: string;

  @Transform(trimToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;
}
