import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Inject,
  NotFoundException,
  Param,
  Patch,
} from '@nestjs/common';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { parseId } from '../common/id.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toProductSummary } from './product-detail.mapper.js';
import { PRODUCT_SUMMARY_SELECT } from './product.select.js';

const MAX_STOCK = 2_147_483_647;

class UpdateStockDto {
  @IsInt()
  @Min(0)
  @Max(MAX_STOCK)
  stock!: number;

  @IsInt()
  @Min(0)
  @Max(MAX_STOCK)
  expectedStock!: number;

  @IsOptional()
  @IsString()
  @Matches(/^[1-9]\d{0,18}$/)
  variantId?: string;
}

@Controller('staff/product-manager/products')
@Roles(UserRole.product_manager)
export class ProductStockController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Patch(':productId/stock')
  async updateStock(
    @Param('productId') rawId: string,
    @Body() body: UpdateStockDto,
  ) {
    const productId = parseId(rawId, 'product id');
    const variantId = body.variantId
      ? parseId(body.variantId, 'variant id')
      : null;

    return this.prisma.$transaction(
      async (tx) => {
        // Checkout takes this same lock before changing a size or one-size stock.
        const [locked] = await tx.$queryRaw<{ id: bigint }[]>`
          SELECT id FROM public.products WHERE id = ${productId} AND is_active FOR NO KEY UPDATE
        `;
        if (!locked) throw new NotFoundException('Product not found.');

        const product = await tx.product.findUniqueOrThrow({
          where: { id: productId },
          select: PRODUCT_SUMMARY_SELECT,
        });
        const variant = product.variants.find(({ id }) => id === variantId);
        if (variantId !== null && !variant)
          throw new NotFoundException('Size not found for this product.');
        if (variantId === null && product.variants.length) {
          throw new BadRequestException('Choose a size to update its stock.');
        }

        const currentStock = variant?.stockQuantity ?? product.stockQuantity;
        if (body.expectedStock !== currentStock) {
          throw new ConflictException(
            'Stock changed. Review the current quantity and try again.',
          );
        }
        if (product.stockQuantity - currentStock + body.stock > MAX_STOCK) {
          throw new BadRequestException('The total stock exceeds the maximum.');
        }

        if (variant) {
          await tx.productVariant.update({
            where: { id: variant.id },
            data: { stockQuantity: body.stock },
          });
        } else {
          await tx.product.update({
            where: { id: productId },
            data: { stockQuantity: body.stock },
          });
        }

        return toProductSummary(
          await tx.product.findUniqueOrThrow({
            where: { id: productId },
            select: PRODUCT_SUMMARY_SELECT,
          }),
        );
      },
      { maxWait: 10_000, timeout: 15_000 },
    );
  }
}
