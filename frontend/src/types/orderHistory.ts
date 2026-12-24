/** SCRUM-27. One order as GET /api/me/orders returns it (backend/src/orders/order-history.types.ts). */
export type OrderHistoryStatus = "processing" | "in_transit" | "delivered" | "cancelled";

export type CommentStatus = "pending" | "approved" | "rejected";

export interface OrderHistoryLine {
  /** The order line's own id, unique even when the same product appears twice. */
  id: number | string;
  productId: number | string;
  name: string;
  /** The product model stored on the order, used to find the catalogue photo. */
  model: string | null;
  size?: string;
  imageUrl: string | null;
  quantity: number;
  /** The original unit price and discount stored at checkout. */
  unitListPrice?: number;
  discountRate?: number;
  /** What the customer paid for one unit, after any discount. */
  unitPricePaid: number;
  lineTotal: number;
  delivered: boolean;
  /**
   * SCRUM-45. How many units can be returned now: 0 until delivered, after the return deadline, or
   * once every unit is in a request that was not rejected.
   */
  returnableQuantity: number;
  /** SCRUM-45. The return requests for this line, oldest first. */
  returns: OrderHistoryReturn[];
  review: {
    rating: number;
    hasComment?: boolean;
    commentStatus: CommentStatus | null;
  } | null;
}

/** One return request of an order line. Money is in dollars. */
export interface OrderHistoryReturn {
  /** The return request's id. */
  id: string;
  returnNumber: string;
  status: "requested" | "received" | "refunded" | "rejected";
  quantity: number;
  /** Price paid × quantity. */
  priceTotal: number;
  /** The share of the order tax for these units. */
  taxShare: number;
  /** priceTotal + taxShare. */
  refundAmount: number;
  refundedAt: string | null;
  rejectionReason: string | null;
}

export interface OrderHistoryItem {
  id: number | string;
  orderNumber: string;
  placedAt: string;
  status: OrderHistoryStatus;
  total: number;
  /** SCRUM-44. True only while the order and every one of its deliveries are processing. */
  cancellable: boolean;
  /** SCRUM-45. The first moment returns are closed (00:00 Istanbul on day 31 after purchase). */
  returnDeadline: string;
  /** Present when checkout saved an invoice for this order. */
  invoiceId: number | string | null;
  items: OrderHistoryLine[];
}
