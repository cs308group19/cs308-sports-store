import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { toProductSizes } from '../products/product-detail.mapper.js';
import { PRODUCT_SIZES_SELECT } from '../products/product.select.js';

/** Units of one product that go back on the shelf. */
export interface StockLine {
  productId: bigint;
  /** The size that was bought, or null when the order line has no size. */
  variantId?: bigint | null;
  quantity: number;
}

/**
 * SCRUM-44 and SCRUM-46. Puts products back in stock after a cancelled order or an approved
 * return. It never opens its own transaction: the caller passes `tx`, so the stock change commits
 * or rolls back together with the order or refund it belongs to.
 */
@Injectable()
export class StockService {
  /**
   * Adds the quantities back to each product, one product at a time in ascending id order. Checkout
   * locks products in the same order, so a cancel and a checkout that share products never wait for
   * each other in a circle (no deadlock).
   *
   * SCRUM-114: a product with sizes gets each unit back in the size that was bought. Only the size
   * rows are changed, under the product lock; the database trigger then sets the product total to
   * their sum.
   *
   * `lowerPopularity` is for a cancel only. Popularity counts the units of orders that were not
   * cancelled, so a cancel takes its units off again (never below 0). A returned product was still
   * sold, so a return leaves popularity alone.
   */
  async putBack(
    tx: Prisma.TransactionClient,
    lines: readonly StockLine[],
    options: { lowerPopularity: boolean },
  ): Promise<void> {
    for (const { productId, quantity } of mergeByProduct(lines)) {
      // Checkout and the stock editor take this same lock before they change a size.
      await tx.$queryRaw`
        SELECT id FROM public.products WHERE id = ${productId}::bigint FOR NO KEY UPDATE`;
      const sizes = toProductSizes(
        await tx.productVariant.findMany({
          ...PRODUCT_SIZES_SELECT,
          where: { ...PRODUCT_SIZES_SELECT.where, productId },
        }),
      );

      const productQuantity = sizes.length ? 0 : quantity;
      const popularityDrop = options.lowerPopularity ? quantity : 0;
      await tx.$executeRaw`
        UPDATE public.products
        SET stock_quantity = stock_quantity + ${productQuantity},
            popularity = GREATEST(popularity - ${popularityDrop}, 0)
        WHERE id = ${productId}::bigint`;

      if (sizes.length === 0) continue;
      const ownLines = lines.filter((line) => line.productId === productId);
      for (const [id, units] of unitsBySize(ownLines, sizes)) {
        await tx.productVariant.update({
          where: { id },
          data: { stockQuantity: { increment: units } },
          select: { id: true },
        });
      }
    }
  }
}

/**
 * How many units of one product go back to each size. An order from before the product had sizes
 * has no recorded size. Its units go to the middle size, where the SCRUM-114 migration also put
 * most of the old stock, so the product total stays right.
 */
function unitsBySize(
  lines: readonly StockLine[],
  sizes: readonly { id: string }[],
): Map<bigint, number> {
  const middle = BigInt(sizes[Math.floor((sizes.length - 1) / 2)].id);
  const known = new Set(sizes.map(({ id }) => BigInt(id)));
  const units = new Map<bigint, number>();
  for (const { variantId, quantity } of lines) {
    const id = variantId && known.has(variantId) ? variantId : middle;
    units.set(id, (units.get(id) ?? 0) + quantity);
  }
  return units;
}

/** One line per product (the same product can appear on two lines), sorted by product id. */
export function mergeByProduct(
  lines: readonly StockLine[],
): Array<Pick<StockLine, 'productId' | 'quantity'>> {
  const totals = new Map<bigint, number>();
  for (const { productId, quantity } of lines) {
    totals.set(productId, (totals.get(productId) ?? 0) + quantity);
  }
  return [...totals.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([productId, quantity]) => ({ productId, quantity }));
}
