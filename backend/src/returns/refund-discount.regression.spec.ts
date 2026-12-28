import { describe, expect, it } from 'vitest';
import { checkoutTotals, priceOrderItem } from '../checkout/checkout-totals.js';
import {
  entitledCents,
  lineTaxShares,
  type RefundLine,
  refundCents,
} from './return-refund.js';

/**
 * SCRUM-59. Refunds of discounted prices (SCRUM-46): the price paid of that day plus its tax share,
 * and never more than was paid, however the units are split over requests.
 */

describe('refund amount with a discount', () => {
  /** An order priced exactly as checkout prices it. */
  function order(
    items: Array<{
      id: bigint;
      price: string;
      discount: string;
      quantity: number;
    }>,
  ) {
    const priced = items.map((item) => ({
      ...item,
      ...priceOrderItem(item.price, item.discount, item.quantity),
    }));
    const totals = checkoutTotals(priced);
    const lines: RefundLine[] = priced.map((item) => ({
      id: item.id,
      quantity: item.quantity,
      unitPricePaidCents: Math.round(item.unitPricePaid * 100),
    }));
    const taxCents = Math.round(totals.taxAmount * 100);
    return {
      lines,
      taxCents,
      shares: lineTaxShares(lines, taxCents),
      refundableCents: Math.round((totals.subtotal + totals.taxAmount) * 100),
    };
  }

  it('refunds the discounted price of the day, not the list price', () => {
    // $129.99 at 15% off is $110.49 paid (checkout rounds to the cent); tax 8% = $8.84.
    const { lines, shares } = order([
      { id: 1n, price: '129.99', discount: '15', quantity: 1 },
    ]);
    expect(lines[0].unitPricePaidCents).toBe(11_049);
    expect(refundCents(lines[0], shares.get(1n)!, 1, 0, 0)).toBe(11_049 + 884);
    expect(refundCents(lines[0], shares.get(1n)!, 1, 0, 0)).toBeLessThan(
      12_999,
    );
  });

  it('refunds a full-price line and a discounted line of one order separately and exactly', () => {
    const { lines, shares, refundableCents } = order([
      { id: 1n, price: '80.00', discount: '0', quantity: 1 },
      { id: 2n, price: '45.50', discount: '30', quantity: 2 },
    ]);
    const first = refundCents(lines[0], shares.get(1n)!, 1, 0, 0);
    const second = refundCents(lines[1], shares.get(2n)!, 2, 0, 0);
    expect(first + second).toBe(refundableCents);
  });

  it('never refunds more than was paid, however the units are split over requests', () => {
    // 7 units at 33% off: every way of returning them one, two or three at a time.
    const { lines, shares, refundableCents } = order([
      { id: 9n, price: '17.99', discount: '33', quantity: 7 },
    ]);
    const line = lines[0];
    const tax = shares.get(9n)!;
    for (const split of [
      [1, 1, 1, 1, 1, 1, 1],
      [3, 4],
      [2, 2, 3],
      [7],
      [1, 6],
      [5, 1, 1],
    ]) {
      let units = 0;
      let refunded = 0;
      for (const take of split) {
        const cents = refundCents(line, tax, take, units, refunded);
        expect(cents).toBeGreaterThan(0);
        units += take;
        refunded += cents;
      }
      expect(refunded).toBe(refundableCents);
      expect(refunded).toBe(entitledCents(line, tax, line.quantity));
    }
  });

  it('refunds a 100% discounted line as zero, with no tax', () => {
    const { lines, shares } = order([
      { id: 1n, price: '25.00', discount: '100', quantity: 1 },
      { id: 2n, price: '40.00', discount: '0', quantity: 1 },
    ]);
    expect(refundCents(lines[0], shares.get(1n)!, 1, 0, 0)).toBe(0);
    expect(refundCents(lines[1], shares.get(2n)!, 1, 0, 0)).toBe(4_000 + 320);
  });
});
