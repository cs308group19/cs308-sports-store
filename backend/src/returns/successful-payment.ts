import { toCents } from '../common/money.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * SCRUM-45 and SCRUM-46. Money is refunded only if it was actually taken: the order needs a
 * payment row with status `succeeded`. An order can have more than one payment row, so this
 * always looks for a succeeded one, never for the first row of any status.
 */
export function findSuccessfulPayment(
  db: Pick<Prisma.TransactionClient, 'payment'>,
  orderId: bigint,
) {
  return db.payment.findFirst({
    where: { orderId, status: 'succeeded' },
    orderBy: { id: 'asc' },
    // The card is read only, for the refund email.
    select: { id: true, cardBrand: true, cardLast4: true },
  });
}

/** The 409 when a customer asks to return items of an order without a successful payment. */
export const NO_PAYMENT_TO_RETURN =
  'This order has no successful payment, so it cannot be returned for a refund.';

/** The 409 when the sales manager receives or approves a return of such an order. */
export const NO_PAYMENT_TO_REFUND =
  'This order has no successful payment, so it cannot be refunded.';

/** The 409 when an order was paid more than once: it is not clear which payment to refund. */
export const SEVERAL_PAYMENTS =
  'This order has more than one successful payment, so it cannot be refunded here. Check its payments first.';

/** The 409 when all refunds of the order together would be more than the payment took. */
export const MORE_THAN_WAS_PAID =
  'This refund would give back more than was paid for this order, so it cannot be approved. Check its payment first.';

/**
 * SCRUM-46. Do all refunds of the order, this return included, fit in the one payment that was
 * taken? Called inside the approval, with the order row locked and before anything is written.
 * Two approvals of the same order take turns, so the second one counts the first one's refund.
 */
export async function checkRefundFitsPayment(
  tx: Pick<Prisma.TransactionClient, 'payment' | 'refund' | 'returnItem'>,
  orderId: bigint,
  returnRequestId: bigint,
): Promise<{ allowed: true } | { allowed: false; reason: string }> {
  const payments = await tx.payment.findMany({
    where: { orderId, status: 'succeeded' },
    select: { amount: true },
  });
  if (payments.length > 1) return { allowed: false, reason: SEVERAL_PAYMENTS };

  const earlierRefunds = await tx.refund.findMany({
    where: { orderId },
    select: { amount: true },
  });
  const thisReturn = await tx.returnItem.findMany({
    where: { returnRequestId },
    select: { refundAmount: true },
  });
  const paidCents = payments.reduce(
    (sum, { amount }) => sum + toCents(amount),
    0,
  );
  const refundedCents =
    earlierRefunds.reduce((sum, { amount }) => sum + toCents(amount), 0) +
    thisReturn.reduce((sum, item) => sum + toCents(item.refundAmount), 0);
  return refundedCents > paidCents
    ? { allowed: false, reason: MORE_THAN_WAS_PAID }
    : { allowed: true };
}
