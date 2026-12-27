import type { OrderHistoryStatus } from '../orders/order-history.types.js';

/**
 * The four statuses a return request goes through (prisma ReturnStatus). The enum also has
 * `approved`, which is never stored: an approved request is refunded in the same step.
 */
export const RETURN_STATUSES = [
  'requested',
  'received',
  'refunded',
  'rejected',
] as const;

export type ReturnStatusShown = (typeof RETURN_STATUSES)[number];

export function isReturnStatus(value: unknown): value is ReturnStatusShown {
  return (RETURN_STATUSES as readonly unknown[]).includes(value);
}

/** One returned product line. Money is in dollars; ids are strings (BIGINT). */
export interface ReturnItemView {
  id: string;
  orderItemId: string;
  productId: string;
  productName: string;
  /** The size bought; left out when the order line has none. */
  size?: string;
  quantity: number;
  /** The price paid for one unit at purchase, discount included. */
  unitPricePaid: number;
  /** unitPricePaid × quantity. */
  priceTotal: number;
  /** This line's share of the order tax. */
  taxShare: number;
  /** priceTotal + taxShare: what this line refunds. */
  refundAmount: number;
}

/** A return request as the customer sees it (GET /api/me/returns). */
export interface CustomerReturn {
  id: string;
  returnNumber: string;
  orderId: string;
  orderNumber: string;
  /**
   * The order's own status. A received return is refunded only once this is `delivered`
   * (requirement 14), so the pages can say why an approval is waiting.
   */
  orderStatus: OrderHistoryStatus;
  status: ReturnStatusShown;
  reason: string;
  requestedAt: string;
  items: ReturnItemView[];
  /** The sum of the price paid × quantity of every line. */
  itemsTotal: number;
  /** The sum of the tax shares. */
  taxTotal: number;
  /** itemsTotal + taxTotal: the amount refunded once approved. */
  refundAmount: number;
  refundedAt: string | null;
  rejectionReason: string | null;
  /** When the approval or rejection email was accepted by the mail server; null if not (yet). */
  emailSentAt: string | null;
}

/** SCRUM-46. A return request as the sales manager sees it (GET /api/staff/returns). */
export interface StaffReturn extends CustomerReturn {
  customer: { id: string; name: string; email: string };
  purchasedAt: string;
  /** Istanbul days from the purchase date to today: 0 on the day of purchase. */
  daysSincePurchase: number;
  resolvedAt: string | null;
  /** The sales manager who approved or rejected it. */
  resolvedBy: string | null;
}
