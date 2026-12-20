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
