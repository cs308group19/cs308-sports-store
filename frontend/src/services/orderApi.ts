import { ApiError, apiFetch, assertCurrentApiUser } from "../lib/api";
import type { OrderStatus } from "../types/models";
import type {
  OrderHistoryItem,
  OrderHistoryLine,
  OrderHistoryStatus,
} from "../types/orderHistory";
import { cataloguePhoto } from "./cataloguePhoto";

/** SCRUM-27. The order history page loads the signed-in customer's own orders, newest first. */
export async function fetchOrderHistory(customerId: string): Promise<OrderHistoryItem[]> {
  const orders = await apiFetch<OrderHistoryItem[]>("/me/orders", { expectedUserId: customerId });
  await assertCurrentApiUser(customerId);
  return orders;
}

/** What POST /api/me/orders/:id/cancel answers (backend/src/orders/order-cancel.service.ts). */
export interface CancelOrderResult {
  id: number | string;
  orderNumber: string;
  status: "cancelled";
  cancelledAt: string;
  refundedAmount: number;
  paymentStatus: "pending" | "succeeded" | "failed" | "refunded" | null;
}

/** SCRUM-44. Cancels one of the signed-in customer's orders while it is still processing. */
export function cancelOrder(orderId: number | string, customerId: string): Promise<CancelOrderResult> {
  return apiFetch<CancelOrderResult>(`/me/orders/${encodeURIComponent(String(orderId))}/cancel`, {
    method: "POST",
    expectedUserId: customerId,
  });
}

/**
 * The step the progress tracker shows for an order. A cancelled order has no step: the page says
 * so in words instead.
 */
export function trackerStep(status: OrderHistoryStatus): OrderStatus | null {
  switch (status) {
    case "processing":
      return "Processing";
    case "in_transit":
      return "In transit";
    case "delivered":
      return "Delivered";
    case "cancelled":
      return null;
  }
}

export const ORDER_STATUS_LABEL: Record<OrderHistoryStatus, string> = {
  processing: "Processing",
  in_transit: "In transit",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export function orderErrorMessage(
  error: unknown,
  fallback = "Something went wrong while loading your orders. Please try again.",
): string {
  if (error instanceof ApiError) return error.message;
  return fallback;
}

/**
 * The photo of an order line: the uploaded product photo when there is one, otherwise the
 * catalogue photo for the model saved on the order (the seeded products have no uploaded photo).
 */
export function orderLineImage(line: Pick<OrderHistoryLine, "imageUrl" | "model">): string {
  const uploaded = line.imageUrl?.trim();
  if (uploaded) return uploaded;
  return line.model ? cataloguePhoto(line.model) : "/images/photo-unavailable.svg";
}
