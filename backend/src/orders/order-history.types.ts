import type { ReviewStatus } from '../generated/prisma/enums.js';

/** The four statuses an order can have (prisma OrderStatus). */
export const ORDER_HISTORY_STATUSES = [
  'processing',
  'in_transit',
  'delivered',
  'cancelled',
] as const;

export type OrderHistoryStatus = (typeof ORDER_HISTORY_STATUSES)[number];

/** One product line of an order, as the customer paid for it. Money is in pounds/dollars, rounded to cents. */
export interface OrderHistoryLine {
  /** The order line's own id (order_items.id), unique even when a product appears twice. */
  id: number | string;
  productId: number | string;
  name: string;
  /** The product model stored on the order, used to find the catalogue photo. */
  model: string | null;
  size?: string;
  imageUrl: string | null;
  quantity: number;
  unitListPrice: number;
  discountRate: number;
  unitPricePaid: number;
  lineTotal: number;
  delivered: boolean;
  /**
   * SCRUM-45. How many units the customer can ask to return now: 0 until the item is delivered,
   * after the return deadline, or once every unit is in a request that was not rejected.
   */
  returnableQuantity: number;
  /** SCRUM-45. The return requests for this line, oldest first. */
  returns: OrderHistoryReturn[];
  review: {
    rating: number;
    hasComment: boolean;
    commentStatus: Exclude<ReviewStatus, 'not_applicable'> | null;
  } | null;
}

/** One return request of an order line, as the customer sees it. Money is in dollars. */
export interface OrderHistoryReturn {
  /** The return request's id. */
  id: string;
  returnNumber: string;
  status: 'requested' | 'received' | 'refunded' | 'rejected';
  quantity: number;
  /** Price paid × quantity. */
  priceTotal: number;
  /** This line's share of the order tax for these units. */
  taxShare: number;
  /** What this request refunds for the line: price paid × quantity plus its share of the tax. */
  refundAmount: number;
  /** When the sales manager approved the refund, or null. */
  refundedAt: string | null;
  /** The sales manager's reason, for a rejected request. */
  rejectionReason: string | null;
}

/** One entry of GET /api/me/orders. */
export interface OrderHistoryItem {
  id: number | string;
  orderNumber: string;
  placedAt: string;
  status: OrderHistoryStatus;
  total: number;
  /**
   * SCRUM-44. True only while the order and every one of its deliveries are processing. The
   * Orders page shows "Cancel order" only when this is true.
   */
  cancellable: boolean;
  /** SCRUM-45. The first moment returns are closed (ISO 8601): 00:00 Istanbul on day 31. */
  returnDeadline: string;
  /** The invoice saved with this order, so the customer can open it again from history. */
  invoiceId: number | string | null;
  items: OrderHistoryLine[];
}
