import type { ReturnStatus, StaffReturn } from "../types/returns";
import { money } from "./format";

/** "5 Dec 2026, 10:00" in the store's time zone, like the other staff pages. */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Istanbul",
  });
}

/** SCRUM-46. The tabs of the Refund requests page, in the order a request moves through them. */
export type RefundTab = ReturnStatus | "all";

export const REFUND_TABS: { key: RefundTab; label: string }[] = [
  { key: "requested", label: "Requested" },
  { key: "received", label: "Received" },
  { key: "refunded", label: "Refunded" },
  { key: "rejected", label: "Rejected" },
  { key: "all", label: "All" },
];

export const RETURN_STATUS_LABEL: Record<ReturnStatus, string> = {
  requested: "Requested",
  received: "Received",
  refunded: "Refunded",
  rejected: "Rejected",
};

export function returnStatusClass(status: ReturnStatus): string {
  if (status === "refunded") return "green";
  if (status === "rejected") return "red";
  if (status === "received") return "blue";
  return "orange-status";
}

/**
 * The requests of the selected tab. `keepId` is a request whose failed action's message is showing:
 * it stays in view even if a reload moved it to another tab, so the manager can read why.
 */
export function filterReturns(rows: StaffReturn[], tab: RefundTab, keepId?: string): StaffReturn[] {
  return tab === "all" ? rows : rows.filter((row) => row.status === tab || row.id === keepId);
}

/**
 * The tab to show after an approve or reject: the one of the request's new status, so it stays in
 * view with its "Sending email…" line. The All tab already shows it. When the manager has meanwhile
 * opened a confirm box on another request, the tab stays, so that box and its typed reason stay too.
 */
export function tabAfterAction(
  tab: RefundTab,
  savedStatus: StaffReturn["status"],
  otherBoxOpen: boolean,
): RefundTab {
  if (otherBoxOpen) return tab;
  return tab === "all" ? tab : savedStatus;
}

/**
 * What stays open once the action on request `rowId` has finished: its own box closes, a box open on
 * another request stays exactly as it is (the same object, with its typed reason).
 */
export function closeBoxOf<T extends { id: string }>(open: T | null, rowId: string): T | null {
  return open?.id === rowId ? null : open;
}

export function countByTab(rows: StaffReturn[]): Record<RefundTab, number> {
  const counts: Record<RefundTab, number> = {
    requested: 0,
    received: 0,
    refunded: 0,
    rejected: 0,
    all: rows.length,
  };
  for (const row of rows) counts[row.status] += 1;
  return counts;
}

export type RefundAction = "receive" | "approve" | "reject";

/**
 * The buttons a request shows, from its status only: requested → Mark received or Reject,
 * received → Approve refund or Reject, refunded and rejected → none. The server enforces the same.
 */
export function refundActions(status: ReturnStatus): RefundAction[] {
  if (status === "requested") return ["receive", "reject"];
  if (status === "received") return ["approve", "reject"];
  return [];
}

/**
 * Requirement 14: an order is refunded only once it is delivered. A received return whose order
 * still has an item on its way waits: Approve refund is disabled (Reject stays possible).
 */
export function approveBlocked(row: Pick<StaffReturn, "status" | "orderStatus">): boolean {
  return row.status === "received" && row.orderStatus !== "delivered";
}

export const WAITING_FOR_DELIVERY = "Waiting for the rest of the order to be delivered";

export const ACTION_LABEL: Record<RefundAction, string> = {
  receive: "Mark received",
  approve: "Approve refund",
  reject: "Reject",
};

/** The question asked on the page before the action is sent. */
export function confirmQuestion(action: RefundAction, row: Pick<StaffReturn, "returnNumber" | "refundAmount">): string {
  switch (action) {
    case "receive":
      return `Is the product of ${row.returnNumber} back in the store?`;
    case "approve":
      return `Refund ${money(row.refundAmount)} for ${row.returnNumber}? The products go back in stock and the customer is emailed.`;
    case "reject":
      return `Reject ${row.returnNumber}? The customer is emailed the reason.`;
  }
}

export const CONFIRM_LABEL: Record<RefundAction, string> = {
  receive: "Yes, received",
  approve: "Yes, approve refund",
  reject: "Yes, reject",
};

/** The toast after an action: only what the server answered. */
export function doneMessage(row: Pick<StaffReturn, "returnNumber" | "status" | "refundAmount">): string {
  switch (row.status) {
    case "received":
      return `${row.returnNumber} is marked as received.`;
    case "refunded":
      return `${row.returnNumber} is refunded: ${money(row.refundAmount)}.`;
    case "rejected":
      return `${row.returnNumber} is rejected.`;
    case "requested":
      return `${row.returnNumber} is requested.`;
  }
}

/** "Approved by Sam on 5 Dec 2026, 10:00" or "Rejected by ...", once decided. */
export function decisionLine(row: Pick<StaffReturn, "status" | "resolvedBy" | "resolvedAt">): string | null {
  if (row.status !== "refunded" && row.status !== "rejected") return null;
  const verb = row.status === "refunded" ? "Approved" : "Rejected";
  const who = row.resolvedBy ? ` by ${row.resolvedBy}` : "";
  const when = row.resolvedAt ? ` on ${formatDateTime(row.resolvedAt)}` : "";
  return `${verb}${who}${when}`;
}

/**
 * Whether the customer's email went out, once the request is decided. The email is sent just after
 * the server answers, so right after an approval or rejection (`justDecided`) a missing sent time
 * means "Sending email…", not "Email not sent".
 */
export function emailLine(row: Pick<StaffReturn, "status" | "emailSentAt">, justDecided = false): string | null {
  if (row.status !== "refunded" && row.status !== "rejected") return null;
  if (row.emailSentAt) return `Email sent ${formatDateTime(row.emailSentAt)}`;
  return justDecided ? "Sending email…" : "Email not sent";
}

/** The answer to an approve or reject whose email has not gone out yet: check again shortly. */
export function emailStillSending(saved: Pick<StaffReturn, "status" | "emailSentAt">): boolean {
  return (saved.status === "refunded" || saved.status === "rejected") && saved.emailSentAt === null;
}

/** How often the Refund requests page reloads quietly. */
export const REFUNDS_REFRESH_MS = 10_000;

/**
 * After an approve or reject, the page checks again quietly at these times (ms after the decision)
 * whether the email went out. The mail server can be slow, so it keeps showing "Sending email…"
 * until the email is recorded or EMAIL_SENDING_MS have passed; only then "Email not sent".
 */
export const EMAIL_CHECKS_MS = [2_000, 5_000, 10_000, 20_000];
export const EMAIL_SENDING_MS = 30_000;

/** The requests decided less than EMAIL_SENDING_MS ago (`decidedAt`: id → decision time in ms). */
export function sendingEmailIds(decidedAt: Record<string, number>, now: number): string[] {
  return Object.entries(decidedAt)
    .filter(([, at]) => now - at < EMAIL_SENDING_MS)
    .map(([id]) => id);
}

/**
 * The page reloads quietly only while the tab is visible and the manager is not in the middle of
 * something: no confirm box open (a reason may be half typed) and no save running.
 */
export function quietReloadAllowed(page: { hidden: boolean; confirming: boolean; saving: boolean }): boolean {
  return !page.hidden && !page.confirming && !page.saving;
}

/**
 * The open confirm box, if it still makes sense, otherwise null: when its request is gone, is not in
 * the selected tab any more, or its status no longer allows the action (someone else decided it).
 * The page then closes the box, so the quiet reload runs again and the row shows its new buttons.
 */
export function confirmStillOpen<T extends { id: string; action: RefundAction }>(
  confirming: T | null,
  rows: Pick<StaffReturn, "id" | "status">[],
  tab: RefundTab,
): T | null {
  if (!confirming) return null;
  const row = rows.find(({ id }) => id === confirming.id);
  if (!row) return null;
  if (tab !== "all" && row.status !== tab) return null;
  if (!refundActions(row.status).includes(confirming.action)) return null;
  return confirming;
}
