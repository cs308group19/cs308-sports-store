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
 * requests that were not rejected and those requests refund `alreadyRefundedCents`.
 *
 * The price part is always `units × unitPricePaidCents`. The tax part is the difference between
 * the tax `alreadyUnits + units` are entitled to and the tax the earlier requests already hold:
 *
 *   taxHeld = alreadyRefundedCents − alreadyUnits × unitPricePaidCents
 *   tax     = min( max( round(lineTax × (alreadyUnits + units) / quantity) − taxHeld, 0 ),
 *                  lineTax − taxHeld )
 *
 * Without rejections this is exactly the difference of two `entitledCents`, so the requests of one
 * line add up to the line total plus its tax share, however it is split. A rejection can leave the
 * remaining requests holding a cent more than their units are entitled to; the clamp then gives
 * the next request 0 tax instead of a negative tax, and never more than the tax still left. So the
 * tax part is never negative, the line never refunds more than its total plus its tax, and once
 * every unit is in a request that was not rejected, the line refunds exactly that.
 */
export function refundCents(
  line: RefundLine,
  lineTaxCents: number,
  units: number,
  alreadyUnits: number,
  alreadyRefundedCents: number,
): number {
  const taxHeld = alreadyRefundedCents - alreadyUnits * line.unitPricePaidCents;
  const taxEntitled = Math.round(
    (lineTaxCents * (alreadyUnits + units)) / line.quantity,
  );
  const tax = Math.min(
    Math.max(taxEntitled - taxHeld, 0),
    lineTaxCents - taxHeld,
  );
  return units * line.unitPricePaidCents + tax;
}
