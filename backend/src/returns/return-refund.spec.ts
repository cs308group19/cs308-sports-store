import { checkoutTotals, priceOrderItem } from '../checkout/checkout-totals.js';
import {
  entitledCents,
  lineTaxShares,
  type RefundLine,
  refundCents,
} from './return-refund.js';

/** SCRUM-45. Refund amounts in whole cents: price paid plus a share of the tax, never the delivery. */
describe('refund amounts', () => {
  /** Lines priced the way checkout prices them, with the order totals checkout would save. */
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
    return {
      lines,
      taxCents: Math.round(totals.taxAmount * 100),
      subtotalCents: Math.round(totals.subtotal * 100),
      totalCents: Math.round(totals.totalAmount * 100),
      deliveryCents: Math.round(totals.deliveryFee * 100),
    };
  }

  it('refunds the discounted price paid plus 8% tax for a one-line order', () => {
    // $100.00 with 20% off = $80.00 paid; tax 8% = $6.40 per unit.
    const { lines, taxCents } = order([
      { id: 1n, price: '100.00', discount: '20', quantity: 2 },
    ]);
    const shares = lineTaxShares(lines, taxCents);
    expect(shares.get(1n)).toBe(1280);
    expect(refundCents(lines[0], 1280, 1, 0, 0)).toBe(8640);
    expect(refundCents(lines[0], 1280, 1, 1, 8640)).toBe(8640);
  });

  it('gives each line a tax share and the shares add up to the order tax exactly', () => {
    // Three lines whose separate 8% would round to 1 cent too much.
    const { lines, taxCents } = order([
      { id: 5n, price: '0.19', discount: '0', quantity: 1 },
      { id: 6n, price: '0.19', discount: '0', quantity: 1 },
      { id: 7n, price: '0.19', discount: '0', quantity: 1 },
    ]);
    // 57 cents × 8% = 4.56 → 5 cents of tax; rounding each line alone would give 2 + 2 + 2 = 6.
    expect(taxCents).toBe(5);
    const shares = lineTaxShares(lines, taxCents);
    expect([...shares.values()]).toEqual([2, 1, 2]);
    expect([...shares.values()].reduce((a, b) => a + b, 0)).toBe(taxCents);
  });

  it('takes the lines in id order, whatever order they come in', () => {
    const lines: RefundLine[] = [
      { id: 9n, quantity: 1, unitPricePaidCents: 19 },
      { id: 2n, quantity: 1, unitPricePaidCents: 19 },
    ];
    expect([...lineTaxShares(lines, 3).entries()]).toEqual([
      [2n, 2],
      [9n, 1],
    ]);
  });

  it('gives no tax share when the subtotal is zero', () => {
    expect(
      lineTaxShares([{ id: 1n, quantity: 1, unitPricePaidCents: 0 }], 0).get(
        1n,
      ),
    ).toBe(0);
  });

  it('splits a line tax that does not divide evenly so the units still add up to the line', () => {
    const line: RefundLine = { id: 1n, quantity: 3, unitPricePaidCents: 333 };
    const lineTax = 80; // 999 cents × 8% = 79.92 → 80
    const first = refundCents(line, lineTax, 1, 0, 0);
    const second = refundCents(line, lineTax, 1, 1, first);
    const third = refundCents(line, lineTax, 1, 2, first + second);
    expect([first, second, third]).toEqual([360, 359, 360]);
    expect(first + second + third).toBe(entitledCents(line, lineTax, 3));
    expect(entitledCents(line, lineTax, 3)).toBe(999 + 80);
  });

  it('never refunds more than subtotal + tax, however the units are split into requests', () => {
    const { lines, taxCents, subtotalCents, totalCents, deliveryCents } = order(
      [
        { id: 1n, price: '19.99', discount: '15', quantity: 3 },
        { id: 2n, price: '7.49', discount: '0', quantity: 1 },
        { id: 3n, price: '0.99', discount: '50', quantity: 7 },
      ],
    );
    expect(deliveryCents).toBe(800);
    const shares = lineTaxShares(lines, taxCents);

    // Each line returned one unit at a time, in a different order of requests per line.
    let refunded = 0;
    for (const line of lines) {
      let units = 0;
      let lineRefunded = 0;
      while (units < line.quantity) {
        const amount = refundCents(
          line,
          shares.get(line.id)!,
          1,
          units,
          lineRefunded,
        );
        lineRefunded += amount;
        units += 1;
      }
      refunded += lineRefunded;
    }
    expect(refunded).toBe(subtotalCents + taxCents);
    expect(refunded).toBe(totalCents - deliveryCents);
  });
});
