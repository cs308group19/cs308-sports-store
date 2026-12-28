import type { ReturnRequestBody } from "../services/returnApi";
import type { OrderHistoryItem, OrderHistoryLine, OrderHistoryReturn } from "../types/orderHistory";
import type { CustomerReturn, ReturnStatus } from "../types/returns";
import { money } from "./format";
import { formatInvoiceDate } from "./invoiceFormat";
import { returnStatusClass } from "./refunds";

export const MAX_REASON_LENGTH = 1000;

/**
 * SCRUM-45. "Return" shows only when the server says units of this line can be returned now
 * (delivered, before the deadline, not all units already asked back).
 */
export function canReturn(line: Pick<OrderHistoryLine, "returnableQuantity">): boolean {
  return line.returnableQuantity > 0;
}

/** The lines of an order that can be returned now: the ones the return form lists. */
export function returnableLines(order: Pick<OrderHistoryItem, "items">): OrderHistoryLine[] {
  return order.items.filter(canReturn);
}

/**
 * "Returns closed on <date>" under a delivered line once the deadline has passed. The date is the
 * last day a return was allowed: `returnDeadline` is midnight at the start of the next day, so the
 * Istanbul date of one millisecond before it.
 */
export function returnsClosedText(
  order: Pick<OrderHistoryItem, "status" | "returnDeadline">,
  line: Pick<OrderHistoryLine, "delivered">,
  now: Date,
): string | null {
  if (order.status === "cancelled" || !line.delivered) return null;
  if (now.getTime() < new Date(order.returnDeadline).getTime()) return null;
  const lastReturnDay = new Date(new Date(order.returnDeadline).getTime() - 1).toISOString();
  return `Returns closed on ${formatInvoiceDate(lastReturnDay)}`;
}

/** What the wording of a return needs: its status, amount, refund date and the store's reason. */
type ReturnWordingInput = Pick<OrderHistoryReturn, "status" | "refundAmount" | "refundedAt" | "rejectionReason">;

/**
 * The customer's words for each return status, used on My orders and My returns: the badge, and
 * the line under it. The staff page keeps its own tab labels (Requested, Received, ...).
 */
export const RETURN_WORDING: Record<ReturnStatus, { badge: string; line: (entry: ReturnWordingInput) => string }> = {
  requested: {
    badge: "Return pending",
    line: () => "Send the item back to RALLY. The refund is reviewed once the store receives it.",
  },
  received: {
    badge: "Return received",
    line: () => "The store has it. The refund is being reviewed",
  },
  refunded: {
    badge: "Refunded",
    line: (entry) =>
      entry.refundedAt
        ? `${money(entry.refundAmount)} refunded on ${formatInvoiceDate(entry.refundedAt)}`
        : `${money(entry.refundAmount)} refunded`,
  },
  rejected: {
    badge: "Return rejected",
    line: (entry) =>
      entry.rejectionReason
        ? `Reason from the store: ${entry.rejectionReason}`
        : "The store could not accept this return.",
  },
};

/**
 * The line under a return's badge. A received return whose order still has an item on its way
 * says that the refund waits for the rest of the order (requirement 14); otherwise RETURN_WORDING.
 */
export function returnLineText(entry: ReturnWordingInput, orderStatus: OrderHistoryItem["status"]): string {
  if (entry.status === "received" && orderStatus !== "delivered") {
    return "The store has it. The refund can be reviewed once the rest of your order is delivered.";
  }
  return RETURN_WORDING[entry.status].line(entry);
}

/** The badge's classes: the colours of the staff status pills, in the larger customer size. */
export function returnBadgeClass(status: ReturnStatus): string {
  return `status return-badge ${returnStatusClass(status)}`;
}

/** Still open: the store has not refunded or rejected it yet. */
export function isReturnInProgress(entry: Pick<OrderHistoryReturn, "status">): boolean {
  return entry.status === "requested" || entry.status === "received";
}

/** "Refund for this item: $59.40", or null for a rejected return (nothing is refunded). */
export function lineRefundText(entry: Pick<OrderHistoryReturn, "status" | "refundAmount">): string | null {
  return entry.status === "rejected" ? null : `Refund for this item: ${money(entry.refundAmount)}`;
}

/**
 * Under a refunded or rejected return on My returns: the decision was also emailed. Shown only once
 * the mail server has accepted the email, so it never claims an email that was not sent.
 */
export function returnEmailNote(entry: Pick<CustomerReturn, "status" | "emailSentAt">): string | null {
  const decided = entry.status === "refunded" || entry.status === "rejected";
  return decided && entry.emailSentAt ? "We emailed the details to you." : null;
}

/** "1 item" or "2 items". */
export function itemCountText(quantity: number): string {
  return quantity === 1 ? "1 item" : `${quantity} items`;
}

/** The small print under a return on My orders: "1 item · includes $4.40 tax · Ref. RET-1". */
export function returnDetailsText(entry: Pick<OrderHistoryReturn, "quantity" | "taxShare" | "returnNumber">): string {
  return `${itemCountText(entry.quantity)} · includes ${money(entry.taxShare)} tax · Ref. ${entry.returnNumber}`;
}

/**
 * How many returns of an order are still open. One return can cover several lines of the order,
 * so returns are counted by their id, not by line.
 */
export function returnsInProgress(order: Pick<OrderHistoryItem, "items">): number {
  const open = new Set<string>();
  for (const line of order.items) {
    for (const entry of line.returns) {
      if (isReturnInProgress(entry)) open.add(entry.id);
    }
  }
  return open.size;
}

/** "1 return in progress" or "2 returns in progress", or null when there is none. */
export function returnsInProgressText(count: number): string | null {
  if (count === 0) return null;
  return count === 1 ? "1 return in progress" : `${count} returns in progress`;
}

/** My returns keeps refreshing while any return is still waiting for the store. */
export function returnsNeedRefresh(returns: ReadonlyArray<Pick<CustomerReturn, "status">>): boolean {
  return returns.some(isReturnInProgress);
}

/** What the customer is filling in: the chosen lines with their quantity, and the reason. */
export interface ReturnDraft {
  /** Line id → quantity typed, for each ticked line. */
  chosen: Record<string, string>;
  reason: string;
}

/** A new draft with one line ticked (the line whose "Return" was clicked), one unit. */
export function startDraft(line: Pick<OrderHistoryLine, "id">): ReturnDraft {
  return { chosen: { [String(line.id)]: "1" }, reason: "" };
}

/**
 * The request body, or the first problem in words. The server checks everything again; this only
 * keeps the customer from sending a request that cannot be right.
 */
export function buildReturnRequest(
  order: Pick<OrderHistoryItem, "items">,
  draft: ReturnDraft,
): { body: ReturnRequestBody } | { error: string } {
  const items: ReturnRequestBody["items"] = [];
  for (const line of returnableLines(order)) {
    const typed = draft.chosen[String(line.id)];
    if (typed === undefined) continue;
    const quantity = Number(typed);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > line.returnableQuantity) {
      return { error: `Choose 1 to ${line.returnableQuantity} of ${line.name}${line.size ? ` (size ${line.size})` : ""}.` };
    }
    items.push({ orderItemId: String(line.id), quantity });
  }
  if (items.length === 0) return { error: "Choose at least one item to return." };
  const reason = draft.reason.trim();
  if (reason.length === 0) return { error: "Tell us why you are returning it." };
  if (reason.length > MAX_REASON_LENGTH) {
    return { error: `The reason can be at most ${MAX_REASON_LENGTH} characters.` };
  }
  return { body: { items, reason } };
}

/**
 * The toast after a request, with the amount the server saved. It promises nothing: the sales
 * manager can still reject the return.
 */
export function requestedMessage(saved: CustomerReturn): string {
  return `Return requested. If the store accepts it, ${money(saved.refundAmount)} goes back to your card.`;
}
