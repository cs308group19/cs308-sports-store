import type { CancelOrderResult } from "../services/orderApi";
import type { OrderHistoryItem } from "../types/orderHistory";
import { money } from "./format";

/**
 * SCRUM-44. The Orders page shows "Cancel order" only when the server says the order can be
 * cancelled (the order and every delivery are processing). The page never decides it from the
 * status alone: an order can say processing while one item has already shipped.
 */
export function canCancel(order: Pick<OrderHistoryItem, "cancellable">): boolean {
  return order.cancellable;
}

export function cancelQuestion(order: Pick<OrderHistoryItem, "total">): string {
  return `Cancel this order? Your payment of ${money(order.total)} will be refunded.`;
}

/** The toast after a cancel. It says only what the server answered: never that an email was sent. */
export function cancelledMessage(result: CancelOrderResult): string {
  const refund =
    result.paymentStatus === "refunded" ? ` Your payment of ${money(result.refundedAmount)} was refunded.` : "";
  return `Order ${result.orderNumber} was cancelled.${refund}`;
}
