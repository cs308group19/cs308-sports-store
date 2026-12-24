import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';

/** Units of one product that go back on the shelf. */
export interface StockLine {
  productId: bigint;
  /**
   * The size that was bought, or null when the order line has no size. Not used yet: per-size
   * restock comes with SCRUM-114 (#42).
   */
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
      const popularityDrop = options.lowerPopularity ? quantity : 0;
      await tx.$executeRaw`
        UPDATE public.products
        SET stock_quantity = stock_quantity + ${quantity},
            popularity = GREATEST(popularity - ${popularityDrop}, 0)
        WHERE id = ${productId}::bigint`;
    }
  }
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
