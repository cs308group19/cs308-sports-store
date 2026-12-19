import type { ReturnRequestBody } from "../services/returnApi";
import type { OrderHistoryItem, OrderHistoryLine, OrderHistoryReturn } from "../types/orderHistory";
import type { CustomerReturn } from "../types/returns";
import { money } from "./format";
import { formatInvoiceDate } from "./invoiceFormat";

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

/** "Returns closed on <date>" under a delivered line once the deadline has passed. */
export function returnsClosedText(
  order: Pick<OrderHistoryItem, "status" | "returnDeadline">,
  line: Pick<OrderHistoryLine, "delivered">,
  now: Date,
): string | null {
  if (order.status === "cancelled" || !line.delivered) return null;
  if (now.getTime() < new Date(order.returnDeadline).getTime()) return null;
  return `Returns closed on ${formatInvoiceDate(order.returnDeadline)}`;
}

/** "$20.00 + tax $1.60 = $21.60": the price paid for the units, their tax share and the total. */
export function refundSplitText(entry: Pick<OrderHistoryReturn, "priceTotal" | "taxShare" | "refundAmount">): string {
  return `${money(entry.priceTotal)} + tax ${money(entry.taxShare)} = ${money(entry.refundAmount)}`;
}

/** One return of a line in words: Requested, Received, Refunded $X on <date> or Rejected: reason. */
export function returnStatusText(entry: OrderHistoryReturn): string {
  const units = `${entry.quantity} × ${entry.returnNumber}`;
  const split = `${units}: ${refundSplitText(entry)}`;
  switch (entry.status) {
    case "requested":
      return `Return requested (${split})`;
    case "received":
      return `Return received by the store (${split})`;
    case "refunded":
      return entry.refundedAt
        ? `Refunded ${money(entry.refundAmount)} on ${formatInvoiceDate(entry.refundedAt)} (${split})`
        : `Refunded ${money(entry.refundAmount)} (${split})`;
    case "rejected":
      return entry.rejectionReason
        ? `Return rejected: ${entry.rejectionReason} (${units})`
        : `Return rejected (${units})`;
  }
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
      return { error: `Choose 1 to ${line.returnableQuantity} of ${line.name}.` };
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

/** The toast after a request: only what the server answered. */
export function requestedMessage(saved: CustomerReturn): string {
  return `Return ${saved.returnNumber} requested. ${money(saved.refundAmount)} will be refunded once the sales manager approves it.`;
}
