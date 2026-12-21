import type { CancelOrderResult } from "../services/orderApi";
import type { OrderHistoryItem, OrderHistoryLine } from "../types/orderHistory";
import { money } from "./format";

/**
 * SCRUM-44. The Orders page shows "Cancel order" only when the server says the order can be
 * cancelled (the order and every delivery are processing). The page never decides it from the
 * status alone: an order can say processing while one item has already shipped.
 */
export function canCancel(order: Pick<OrderHistoryItem, "cancellable">): boolean {
  return order.cancellable;
}

/** The order history has no payment field, so the question is true whether or not it was paid. */
export function cancelQuestion(order: Pick<OrderHistoryItem, "total">): string {
  return `Cancel this order? If you paid for it, the full amount (${money(order.total)}) will be refunded.`;
}

/**
 * The toast after a cancel. It says only what the server answered: never that an email was sent,
 * and a refund only when the server refunded money (an order without a succeeded payment gets 0).
 */
export function cancelledMessage(result: CancelOrderResult): string {
  const refund = result.refundedAmount > 0 ? ` Your payment of ${money(result.refundedAmount)} was refunded.` : "";
  return `Order ${result.orderNumber} was cancelled.${refund}`;
}

/**
 * "Write a review" or "Add a comment": for a delivered product that has no comment yet. A
 * cancelled order shows no review button, even if the server ever said a line was delivered.
 */
export function canReview(
  order: Pick<OrderHistoryItem, "status">,
  line: Pick<OrderHistoryLine, "delivered" | "review">,
): boolean {
  if (order.status === "cancelled" || !line.delivered) return false;
  return !(line.review?.hasComment ?? Boolean(line.review?.commentStatus));
}

export const CANCEL_BLOCKED_TEXT = "This order can no longer be cancelled because an item has already shipped.";

/**
 * Why a "Processing" order shows no "Cancel order": one of its items has already shipped (the order
 * shows its least advanced delivery, so it can still say processing). Null otherwise.
 */
export function cancelBlockedText(order: Pick<OrderHistoryItem, "status" | "cancellable">): string | null {
  return order.status === "processing" && !order.cancellable ? CANCEL_BLOCKED_TEXT : null;
}

/** A line that has arrived while the rest of the order is still on its way. */
export function deliveredBeforeOrder(
  order: Pick<OrderHistoryItem, "status">,
  line: Pick<OrderHistoryLine, "delivered">,
): boolean {
  return order.status !== "delivered" && order.status !== "cancelled" && line.delivered;
}
