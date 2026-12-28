import { formatCents } from '../common/money.js';
import { productLabel } from '../common/product-label.js';

/**
 * SCRUM-45 and SCRUM-46. The notifications about a return request (the emails are built in
 * mail/customer-emails.ts).
 *
 * There is no column for a rejection reason (and no migration), so the reason is the body of the
 * rejection notification and the return number is in its title. `rejectionTitle` writes that title
 * and is used to find it again.
 */
export function rejectionTitle(returnNumber: string): string {
  return `Return ${returnNumber} rejected`;
}

/** The rejection notification of a return among its order's refund notifications, or null. */
export function findRejectionNotice<T extends { title: string }>(
  returnNumber: string,
  notifications: readonly T[],
): T | null {
  const title = rejectionTitle(returnNumber);
  return notifications.find((notice) => notice.title === title) ?? null;
}

/** The rejection reason of a return, or null. */
export function rejectionReason(
  returnNumber: string,
  notifications: ReadonlyArray<{ title: string; body: string }>,
): string | null {
  return findRejectionNotice(returnNumber, notifications)?.body ?? null;
}

export function approvalTitle(returnNumber: string): string {
  return `Refund approved for ${returnNumber}`;
}

/** One returned line in cents, for the approval text. */
export interface RefundedLine {
  productName: string;
  /** The size bought; left out when the order line has none. */
  size?: string;
  quantity: number;
  unitPricePaidCents: number;
  refundCents: number;
}

/**
 * The approval notification: the refunded amount and its split (price paid × quantity, tax share,
 * total) for each line. The email has its own layout (`refundEmail` in mail/customer-emails.ts)
 * with the same amounts.
 */
export function approvalText(
  returnNumber: string,
  orderNumber: string,
  lines: readonly RefundedLine[],
): string {
  const total = lines.reduce((sum, line) => sum + line.refundCents, 0);
  const rows = lines.map((line) => {
    const priceCents = line.unitPricePaidCents * line.quantity;
    return `- ${productLabel(line)}: ${line.quantity} × ${formatCents(line.unitPricePaidCents)} = ${formatCents(priceCents)}, tax share ${formatCents(line.refundCents - priceCents)}, refunded ${formatCents(line.refundCents)}`;
  });
  return [
    `Your return ${returnNumber} for order ${orderNumber} was received and the refund is approved.`,
    ...rows,
    `Refunded amount: ${formatCents(total)}`,
    'The refund goes back to the card you paid with.',
  ].join('\n');
}
