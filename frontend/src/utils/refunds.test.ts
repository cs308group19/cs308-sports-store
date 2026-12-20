import { describe, expect, it } from "vitest";
import type { StaffReturn } from "../types/returns";
import {
  approveBlocked,
  confirmQuestion,
  countByTab,
  decisionLine,
  doneMessage,
  emailLine,
  emailStillSending,
  filterReturns,
  quietReloadAllowed,
  refundActions,
} from "./refunds";

const row = (overrides: Partial<StaffReturn> = {}): StaffReturn => ({
  id: "5",
  returnNumber: "RET-1",
  orderId: "31",
  orderNumber: "RLY-9",
  orderStatus: "delivered",
  status: "requested",
  reason: "Too small",
  requestedAt: "2026-12-05T07:00:00.000Z",
  items: [],
  itemsTotal: 20,
  taxTotal: 1.6,
  refundAmount: 21.6,
  refundedAt: null,
  rejectionReason: null,
  customer: { id: "c1", name: "Ada Owner", email: "ada@example.invalid" },
  purchasedAt: "2026-12-01T07:00:00.000Z",
  daysSincePurchase: 4,
  resolvedAt: null,
  resolvedBy: null,
  emailSentAt: null,
  ...overrides,
});

/** SCRUM-46. The refund page's rules, from the request's status only. */
describe("refund page rules", () => {
  it("blocks Approve refund for a received return until the whole order is delivered", () => {
    expect(approveBlocked(row({ status: "received", orderStatus: "processing" }))).toBe(true);
    expect(approveBlocked(row({ status: "received", orderStatus: "in_transit" }))).toBe(true);
    expect(approveBlocked(row({ status: "received", orderStatus: "delivered" }))).toBe(false);
    // A request not yet received is not blocked by this rule (it has no Approve button anyway).
    expect(approveBlocked(row({ status: "requested", orderStatus: "processing" }))).toBe(false);
  });

  it("offers Mark received or Reject, then Approve or Reject, then nothing", () => {
    expect(refundActions("requested")).toEqual(["receive", "reject"]);
    expect(refundActions("received")).toEqual(["approve", "reject"]);
    expect(refundActions("refunded")).toEqual([]);
    expect(refundActions("rejected")).toEqual([]);
  });

  it("filters and counts by status", () => {
    const rows = [row(), row({ id: "6", status: "refunded" }), row({ id: "7", status: "refunded" })];
    expect(filterReturns(rows, "refunded").map(({ id }) => id)).toEqual(["6", "7"]);
    expect(filterReturns(rows, "all")).toHaveLength(3);
    expect(countByTab(rows)).toEqual({
      requested: 1,
      received: 0,
      refunded: 2,
      rejected: 0,
      all: 3,
    });
  });

  it("asks with the amount before approving", () => {
    expect(confirmQuestion("approve", row())).toBe(
      "Refund $21.60 for RET-1? The products go back in stock and the customer is emailed.",
    );
  });

  it("says only what the server answered", () => {
    expect(doneMessage(row({ status: "refunded" }))).toBe("RET-1 is refunded: $21.60.");
    expect(doneMessage(row({ status: "received" }))).toBe("RET-1 is marked as received.");
  });

  it("shows who decided and whether the email went out, once decided", () => {
    expect(decisionLine(row())).toBeNull();
    expect(emailLine(row({ status: "received" }))).toBeNull();
    const refunded = row({
      status: "refunded",
      resolvedBy: "Sam Sales",
      resolvedAt: "2026-12-05T07:00:00.000Z",
    });
    expect(decisionLine(refunded)).toBe("Approved by Sam Sales on 5 Dec 2026, 10:00");
    expect(emailLine(refunded)).toBe("Email not sent");
    expect(emailLine({ ...refunded, emailSentAt: "2026-12-05T07:01:00.000Z" })).toBe("Email sent 5 Dec 2026, 10:01");
    expect(decisionLine(row({ status: "rejected", resolvedBy: "Sam Sales" }))).toBe("Rejected by Sam Sales");
  });

  it("says Sending email… only for the request just decided, until the email is sent", () => {
    const refunded = row({ status: "refunded" });
    expect(emailLine(refunded, true)).toBe("Sending email…");
    expect(emailLine(refunded)).toBe("Email not sent");
    expect(emailLine({ ...refunded, emailSentAt: "2026-12-05T07:01:00.000Z" }, true)).toBe(
      "Email sent 5 Dec 2026, 10:01",
    );
    expect(emailLine(row({ status: "received" }), true)).toBeNull();
  });

  it("checks the email again only after an approval or rejection answered without a sent time", () => {
    expect(emailStillSending(row({ status: "refunded" }))).toBe(true);
    expect(emailStillSending(row({ status: "rejected" }))).toBe(true);
    expect(emailStillSending(row({ status: "refunded", emailSentAt: "2026-12-05T07:01:00.000Z" }))).toBe(false);
    expect(emailStillSending(row({ status: "received" }))).toBe(false);
  });

  it("reloads quietly only while visible, with no confirm box open and no save running", () => {
    expect(quietReloadAllowed({ hidden: false, confirming: false, saving: false })).toBe(true);
    expect(quietReloadAllowed({ hidden: true, confirming: false, saving: false })).toBe(false);
    expect(quietReloadAllowed({ hidden: false, confirming: true, saving: false })).toBe(false);
    expect(quietReloadAllowed({ hidden: false, confirming: false, saving: true })).toBe(false);
  });
});
