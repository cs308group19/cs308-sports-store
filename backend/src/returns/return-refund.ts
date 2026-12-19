/**
 * SCRUM-45. How much a return refunds, in whole cents.
 *
 * Course requirement 16: the customer gets back the price paid at purchase, with the discount of
 * that day, even if the campaign has ended since. So the refund uses `OrderItem.unitPricePaid`,
 * never the product's current price. The order's tax is refunded too, in proportion; the delivery
 * fee is never refunded on a return.
 *
 * Everything is in whole cents and built so the refunds of one order can never add up to more than
 * subtotal + tax (= totalAmount − deliveryFee).
 */

/** One order line as the refund maths needs it. */
export interface RefundLine {
  id: bigint;
  quantity: number;
  unitPricePaidCents: number;
}

/**
 * Each line's share of the order tax, so that the shares add up to the tax exactly. Lines are
 * taken in id order with a running total:
 *
 *   lineTax_i = round(tax × cumulativeLineCents_i / subtotalCents) − tax already given to earlier lines
 *
 * Rounding each line on its own could lose or add a cent; the running total cannot, because the
 * last line's cumulative total is the whole subtotal, which gets exactly the whole tax.
 */
export function lineTaxShares(
  lines: readonly RefundLine[],
  taxCents: number,
): Map<bigint, number> {
  const sorted = [...lines].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const subtotalCents = sorted.reduce(
    (sum, line) => sum + line.unitPricePaidCents * line.quantity,
    0,
  );
  const shares = new Map<bigint, number>();
  let cumulativeCents = 0;
  let taxGiven = 0;
  for (const line of sorted) {
    cumulativeCents += line.unitPricePaidCents * line.quantity;
    const taxUpToHere =
      subtotalCents === 0
        ? 0
        : Math.round((taxCents * cumulativeCents) / subtotalCents);
    shares.set(line.id, taxUpToHere - taxGiven);
    taxGiven = taxUpToHere;
  }
  return shares;
}

/** What returning `units` of a line is worth in total: price paid plus that part of its tax. */
export function entitledCents(
  line: RefundLine,
  lineTaxCents: number,
  units: number,
): number {
  return (
    units * line.unitPricePaidCents +
    Math.round((lineTaxCents * units) / line.quantity)
  );
}

/**
 * The refund of a new request for `units` of a line, when `alreadyUnits` of it are in earlier
 * requests that were not rejected and those requests refund `alreadyRefundedCents`. Taking the
 * difference of two `entitledCents` means the requests of one line always add up to exactly
 * `entitledCents(line, tax, quantity)` = the line total plus its tax share, however it is split.
 */
export function refundCents(
  line: RefundLine,
  lineTaxCents: number,
  units: number,
  alreadyUnits: number,
  alreadyRefundedCents: number,
): number {
  return (
    entitledCents(line, lineTaxCents, alreadyUnits + units) -
    alreadyRefundedCents
  );
}
