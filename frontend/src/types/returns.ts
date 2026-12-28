import type { OrderHistoryStatus } from "./orderHistory";

/** SCRUM-45. A return request as the API sends it (backend/src/returns/returns.types.ts). Money in dollars. */
export type ReturnStatus = "requested" | "received" | "refunded" | "rejected";

export interface ReturnItemView {
  id: string;
  orderItemId: string;
  productId: string;
  productName: string;
  /** The size bought; missing for a one-size product or an order from before sizes. */
  size?: string;
  quantity: number;
  unitPricePaid: number;
  /** unitPricePaid × quantity. */
  priceTotal: number;
  /** This line's share of the order tax. */
  taxShare: number;
  /** priceTotal + taxShare. */
  refundAmount: number;
}

export interface CustomerReturn {
  id: string;
  returnNumber: string;
  orderId: string;
  orderNumber: string;
  /** The order's own status: a received return is refunded only once it is delivered. */
  orderStatus: OrderHistoryStatus;
  status: ReturnStatus;
  reason: string;
  requestedAt: string;
  items: ReturnItemView[];
  itemsTotal: number;
  taxTotal: number;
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
  daysSincePurchase: number;
  resolvedAt: string | null;
  /** The sales manager who approved or rejected it. */
  resolvedBy: string | null;
}
