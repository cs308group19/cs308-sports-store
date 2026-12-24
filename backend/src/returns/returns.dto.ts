import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsString,
  Length,
  Min,
  NotContains,
  ValidateNested,
} from 'class-validator';

export const MAX_REASON_LENGTH = 1000;
const MAX_ITEMS = 100;

const REASON_RULE = `reason must be 1 to ${MAX_REASON_LENGTH} characters.`;

/** Spaces at both ends are dropped before the length is checked. */
const trimmed = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);

/** One product line of the order and how many of its units go back. */
export class ReturnItemDto {
  /** The order line's id, as a string (database ids are BIGINT). */
  @IsString({ message: 'orderItemId must be a string.' })
  orderItemId!: string;

  @IsInt({ message: 'quantity must be a whole number of at least 1.' })
  @Min(1, { message: 'quantity must be a whole number of at least 1.' })
  quantity!: number;
}

/** POST /api/me/orders/:id/returns. Unknown fields are refused (the global ValidationPipe). */
export class CreateReturnDto {
  @IsArray({ message: 'items must be a list.' })
  @ArrayMinSize(1, { message: 'Choose at least one item to return.' })
  @ArrayMaxSize(MAX_ITEMS, {
    message: `Choose at most ${MAX_ITEMS} items.`,
  })
  @ArrayUnique((item: ReturnItemDto | undefined) => item?.orderItemId, {
    message: 'Each item can be listed only once.',
  })
  @ValidateNested({ each: true })
  @Type(() => ReturnItemDto)
  items!: ReturnItemDto[];

  @trimmed
  @IsString({ message: REASON_RULE })
  @Length(1, MAX_REASON_LENGTH, { message: REASON_RULE })
  // PostgreSQL refuses text with a null character: a 400 here instead of a 500 there.
  @NotContains('\u0000', { message: 'reason must not contain null bytes' })
  reason!: string;
}

/** SCRUM-46. POST /api/staff/returns/:id/reject. The reason is sent to the customer. */
export class RejectReturnDto {
  @trimmed
  @IsString({ message: REASON_RULE })
  @Length(1, MAX_REASON_LENGTH, { message: REASON_RULE })
  // PostgreSQL refuses text with a null character: a 400 here instead of a 500 there.
  @NotContains('\u0000', { message: 'reason must not contain null bytes' })
  reason!: string;
}
