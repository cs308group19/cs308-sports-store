import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsString,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

export const MIN_PRICE = 0.01;
export const MAX_PRICE = 1_000_000;
/** A 100% discount would make the product free, which checkout does not accept. */
export const MAX_DISCOUNT_RATE = 99;
export const MAX_BULK_PRODUCTS = 200;

const PRICE_RULE = `price must be a number from ${MIN_PRICE} to 1,000,000 with at most 2 decimals.`;
const RATE_RULE = `discountRate must be a number from 0 to ${MAX_DISCOUNT_RATE} with at most 2 decimals.`;

const money = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
/** Validates a field only when it was sent, so null is rejected instead of being ignored. */
const whenSent = ValidateIf(
  (_object: unknown, value: unknown) => value !== undefined,
);

export class UpdatePricingDto {
  @whenSent
  @IsNumber(money, { message: PRICE_RULE })
  @Min(MIN_PRICE, { message: PRICE_RULE })
  @Max(MAX_PRICE, { message: PRICE_RULE })
  price?: number;

  @whenSent
  @IsNumber(money, { message: RATE_RULE })
  @Min(0, { message: RATE_RULE })
  @Max(MAX_DISCOUNT_RATE, { message: RATE_RULE })
  discountRate?: number;
}

export class BulkDiscountDto {
  @IsArray({ message: 'productIds must be a list of product ids.' })
  @ArrayMinSize(1, { message: 'Select at least one product.' })
  @ArrayMaxSize(MAX_BULK_PRODUCTS, {
    message: `Select at most ${MAX_BULK_PRODUCTS} products at a time.`,
  })
  @IsString({ each: true, message: 'Each product id must be a string.' })
  productIds!: string[];

  @IsNumber(money, { message: RATE_RULE })
  @Min(0, { message: RATE_RULE })
  @Max(MAX_DISCOUNT_RATE, { message: RATE_RULE })
  discountRate!: number;
}
