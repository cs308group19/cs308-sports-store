import { describe, expect, it } from "vitest";
import type { StaffReturn } from "../types/returns";
import {
  approveBlocked,
  closeBoxOf,
  confirmQuestion,
  confirmStillOpen,
  countByTab,
  decisionLine,
  doneMessage,
  emailLine,
  emailStillSending,
  filterReturns,
  quietReloadAllowed,
  refundActions,
  sendingEmailIds,
  tabAfterAction,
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

  it("keeps Sending email… for each decided request for 30 seconds, rows decided 1 second apart included", () => {
    const decidedAt = { "5": 100_000, "6": 101_000 };
    expect(sendingEmailIds(decidedAt, 100_000)).toEqual(["5", "6"]);
    expect(sendingEmailIds(decidedAt, 102_000)).toEqual(["5", "6"]);
    // Deciding the second row does not drop the first one.
    expect(sendingEmailIds(decidedAt, 129_999)).toEqual(["5", "6"]);
    expect(sendingEmailIds(decidedAt, 130_000)).toEqual(["6"]);
    expect(sendingEmailIds(decidedAt, 131_000)).toEqual([]);
    expect(sendingEmailIds({}, 100_000)).toEqual([]);
  });

  describe("confirmStillOpen", () => {
    const open = { id: "5", action: "approve" as const };
    const received = row({ id: "5", status: "received" });

    it("keeps a box whose request is still in the tab and still allows the action", () => {
      expect(confirmStillOpen(open, [received], "received")).toBe(open);
      expect(confirmStillOpen(open, [received], "all")).toBe(open);
      expect(confirmStillOpen(null, [received], "received")).toBeNull();
    });

    it("closes the box when the request is gone", () => {
      expect(confirmStillOpen(open, [row({ id: "6", status: "received" })], "received")).toBeNull();
    });

    it("closes the box when the request is not in the selected tab", () => {
      expect(confirmStillOpen(open, [received], "requested")).toBeNull();
    });

    it("closes the box when the status no longer allows the action", () => {
      // Someone else approved it while the box was open: refunded allows no action.
      expect(confirmStillOpen(open, [row({ id: "5", status: "refunded" })], "all")).toBeNull();
      // Approve is not possible on a request that is only requested.
      expect(confirmStillOpen(open, [row({ id: "5", status: "requested" })], "all")).toBeNull();
    });
  });

  it("moves to the tab of the new status after an approve or reject, except on All", () => {
    expect(tabAfterAction("received", "refunded", false)).toBe("refunded");
    expect(tabAfterAction("requested", "rejected", false)).toBe("rejected");
    expect(tabAfterAction("received", "rejected", false)).toBe("rejected");
    expect(tabAfterAction("all", "refunded", false)).toBe("all");
  });

  it("keeps the tab after an action while a confirm box is open on another request", () => {
    expect(tabAfterAction("received", "refunded", true)).toBe("received");
    expect(tabAfterAction("requested", "rejected", true)).toBe("requested");
    expect(tabAfterAction("all", "refunded", true)).toBe("all");
  });

  describe("closeBoxOf", () => {
    const box = { id: "5", action: "reject" as const, reason: "Worn" };

    it("closes the box of the request whose action finished", () => {
      expect(closeBoxOf(box, "5")).toBeNull();
    });

    it("keeps a box open on another request, as the same object", () => {
      expect(closeBoxOf(box, "6")).toBe(box);
    });

    it("keeps no box as no box", () => {
      expect(closeBoxOf(null, "5")).toBeNull();
    });
  });

  it("keeps a request with a failed action's message in view, even in another tab", () => {
    const rows = [row({ id: "5", status: "rejected" }), row({ id: "6", status: "received" })];
    expect(filterReturns(rows, "received").map(({ id }) => id)).toEqual(["6"]);
    expect(filterReturns(rows, "received", "5").map(({ id }) => id)).toEqual(["5", "6"]);
    expect(filterReturns(rows, "all", "5").map(({ id }) => id)).toEqual(["5", "6"]);
  });
});
