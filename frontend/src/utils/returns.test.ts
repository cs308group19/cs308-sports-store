import { describe, expect, it } from "vitest";
import type { OrderHistoryItem, OrderHistoryLine, OrderHistoryReturn } from "../types/orderHistory";
import {
  buildReturnRequest,
  canReturn,
  isReturnInProgress,
  itemCountText,
  lineRefundText,
  requestedMessage,
  RETURN_WORDING,
  returnEmailNote,
  returnLineText,
  returnableLines,
  returnBadgeClass,
  returnDetailsText,
  returnsClosedText,
  returnsInProgress,
  returnsInProgressText,
  returnsNeedRefresh,
  startDraft,
} from "./returns";

/** SCRUM-45. The return button and form follow the server's returnableQuantity. */
const line: OrderHistoryLine = {
  id: 40,
  productId: 7,
  name: "Ball",
  model: null,
  imageUrl: null,
  quantity: 2,
  unitPricePaid: 20,
  lineTotal: 40,
  delivered: true,
  returnableQuantity: 2,
  returns: [],
  review: null,
};
const order: Pick<OrderHistoryItem, "status" | "returnDeadline" | "items"> = {
  status: "delivered",
  // Returns close at 00:00 Istanbul on 1 January 2027.
  returnDeadline: "2026-12-31T21:00:00.000Z",
  items: [line, { ...line, id: 41, name: "Cap", returnableQuantity: 0 }],
};

describe("returns", () => {
  it("offers a return only when units can be returned", () => {
    expect(canReturn({ returnableQuantity: 1 })).toBe(true);
    expect(canReturn({ returnableQuantity: 0 })).toBe(false);
    expect(returnableLines(order).map(({ name }) => name)).toEqual(["Ball"]);
  });

  it("says returns are closed only after the deadline, for a delivered line", () => {
    const before = new Date("2026-12-31T20:59:00.000Z");
    const after = new Date("2026-12-31T21:00:00.000Z");
    expect(returnsClosedText(order, line, before)).toBeNull();
    // The last day a return was allowed, not the day the deadline falls on.
    expect(returnsClosedText(order, line, after)).toBe("Returns closed on December 31, 2026");
    expect(returnsClosedText(order, { delivered: false }, after)).toBeNull();
    expect(returnsClosedText({ ...order, status: "cancelled" }, line, after)).toBeNull();
  });

  const entry: OrderHistoryReturn = {
    id: "5",
    returnNumber: "RET-1",
    status: "requested",
    quantity: 1,
    priceTotal: 20,
    taxShare: 1.6,
    refundAmount: 21.6,
    refundedAt: null,
    rejectionReason: null,
  };

  it.each([
    [{ status: "requested" }, "Return pending", "Send the item back to RALLY. The refund is reviewed once the store receives it."],
    [{ status: "received" }, "Return received", "The store has it. The refund is being reviewed"],
    [
      { status: "refunded", refundedAt: "2026-12-05T10:00:00.000Z" },
      "Refunded",
      "$21.60 refunded on December 5, 2026",
    ],
    [{ status: "rejected", rejectionReason: "Used" }, "Return rejected", "Reason from the store: Used"],
  ] as const)("words a return %o for the customer", (change, badge, line) => {
    const shown = { ...entry, ...change };
    expect(RETURN_WORDING[shown.status].badge).toBe(badge);
    expect(RETURN_WORDING[shown.status].line(shown)).toBe(line);
  });

  it("says a received return waits while the rest of the order is on its way", () => {
    const received = { ...entry, status: "received" as const };
    expect(returnLineText(received, "processing")).toBe(
      "The store has it. The refund can be reviewed once the rest of your order is delivered.",
    );
    expect(returnLineText(received, "in_transit")).toBe(
      "The store has it. The refund can be reviewed once the rest of your order is delivered.",
    );
    expect(returnLineText(received, "delivered")).toBe("The store has it. The refund is being reviewed");
    // Only a received return waits; the other statuses keep their words.
    expect(returnLineText({ ...entry, status: "requested" }, "processing")).toBe("Send the item back to RALLY. The refund is reviewed once the store receives it.");
  });

  it("notes the email only for a decided return whose email was sent", () => {
    const sentAt = "2026-12-05T10:00:05.000Z";
    expect(returnEmailNote({ status: "refunded", emailSentAt: sentAt })).toBe("We emailed the details to you.");
    expect(returnEmailNote({ status: "rejected", emailSentAt: sentAt })).toBe("We emailed the details to you.");
    expect(returnEmailNote({ status: "refunded", emailSentAt: null })).toBeNull();
    expect(returnEmailNote({ status: "rejected", emailSentAt: null })).toBeNull();
    expect(returnEmailNote({ status: "received", emailSentAt: sentAt })).toBeNull();
  });

  it("words a rejection without a reason, and a refund without a date", () => {
    expect(RETURN_WORDING.rejected.line({ ...entry, status: "rejected" })).toBe(
      "The store could not accept this return.",
    );
    expect(RETURN_WORDING.refunded.line({ ...entry, status: "refunded" })).toBe("$21.60 refunded");
  });

  it("never writes the old a × b + c = d formula", () => {
    for (const status of ["requested", "received", "refunded", "rejected"] as const) {
      const shown = { ...entry, status, refundedAt: "2026-12-05T10:00:00.000Z", rejectionReason: "Used" };
      const words = [RETURN_WORDING[status].line(shown), lineRefundText(shown) ?? "", returnDetailsText(shown)];
      expect(words.join(" ")).not.toMatch(/[×=+]/);
    }
  });

  it("gives the badge the staff pill colours and the larger customer size", () => {
    expect(returnBadgeClass("requested")).toBe("status return-badge orange-status");
    expect(returnBadgeClass("received")).toBe("status return-badge blue");
    expect(returnBadgeClass("refunded")).toBe("status return-badge green");
    expect(returnBadgeClass("rejected")).toBe("status return-badge red");
  });

  it("shows this item's refund, except for a rejected return", () => {
    expect(lineRefundText(entry)).toBe("Refund for this item: $21.60");
    expect(lineRefundText({ ...entry, status: "refunded" })).toBe("Refund for this item: $21.60");
    expect(lineRefundText({ ...entry, status: "rejected" })).toBeNull();
  });

  it("writes the small print with the item count, the tax and the reference", () => {
    expect(returnDetailsText(entry)).toBe("1 item · includes $1.60 tax · Ref. RET-1");
    expect(returnDetailsText({ ...entry, quantity: 2, taxShare: 3.2 })).toBe(
      "2 items · includes $3.20 tax · Ref. RET-1",
    );
    expect(itemCountText(1)).toBe("1 item");
    expect(itemCountText(3)).toBe("3 items");
  });

  it("counts a return covering two lines of the order once", () => {
    const shared = { ...entry, id: "7" };
    const withReturns = {
      items: [
        { ...line, returns: [shared, { ...entry, id: "8", status: "refunded" as const }] },
        { ...line, id: 41, returns: [shared, { ...entry, id: "9", status: "received" as const }] },
      ],
    };
    expect(returnsInProgress(withReturns)).toBe(2);
    expect(returnsInProgress(order)).toBe(0);
    expect(returnsInProgressText(0)).toBeNull();
    expect(returnsInProgressText(1)).toBe("1 return in progress");
    expect(returnsInProgressText(2)).toBe("2 returns in progress");
  });

  it("keeps My returns refreshing only while a return waits for the store", () => {
    expect(isReturnInProgress({ status: "requested" })).toBe(true);
    expect(isReturnInProgress({ status: "received" })).toBe(true);
    expect(returnsNeedRefresh([{ status: "refunded" }, { status: "received" }])).toBe(true);
    expect(returnsNeedRefresh([{ status: "refunded" }, { status: "rejected" }])).toBe(false);
    expect(returnsNeedRefresh([])).toBe(false);
  });

  it("builds the request from the ticked lines and the trimmed reason", () => {
    const draft = { ...startDraft(line), reason: "  Too small " };
    expect(buildReturnRequest(order, draft)).toEqual({
      body: { items: [{ orderItemId: "40", quantity: 1 }], reason: "Too small" },
    });
    expect(buildReturnRequest(order, { chosen: { "40": "2" }, reason: "x" })).toEqual({
      body: { items: [{ orderItemId: "40", quantity: 2 }], reason: "x" },
    });
  });

  it("names the size in the quantity message, so two sizes are not mixed up", () => {
    const sized = { ...order, items: [{ ...line, size: "42" }] };
    expect(buildReturnRequest(sized, { chosen: { "40": "3" }, reason: "x" })).toEqual({
      error: "Choose 1 to 2 of Ball (size 42).",
    });
  });

  it.each([
    [{ chosen: {}, reason: "x" }, "Choose at least one item to return."],
    [{ chosen: { "40": "3" }, reason: "x" }, "Choose 1 to 2 of Ball."],
    [{ chosen: { "40": "0" }, reason: "x" }, "Choose 1 to 2 of Ball."],
    [{ chosen: { "40": "1" }, reason: "   " }, "Tell us why you are returning it."],
    [{ chosen: { "40": "1" }, reason: "x".repeat(1001) }, "The reason can be at most 1000 characters."],
  ])("refuses the draft %o", (draft, error) => {
    expect(buildReturnRequest(order, draft)).toEqual({ error });
  });

  it("never sends a line that cannot be returned, even if it was ticked", () => {
    expect(buildReturnRequest(order, { chosen: { "41": "1" }, reason: "x" })).toEqual({
      error: "Choose at least one item to return.",
    });
  });

  it("tells the customer the amount the server saved, without promising the refund", () => {
    expect(
      requestedMessage({
        id: "1",
        returnNumber: "RET-1",
        orderId: "31",
        orderNumber: "RLY-31",
        orderStatus: "delivered",
        status: "requested",
        reason: "x",
        requestedAt: "2026-12-02T10:00:00.000Z",
        items: [],
        itemsTotal: 20,
        taxTotal: 1.6,
        refundAmount: 21.6,
        refundedAt: null,
        rejectionReason: null,
        emailSentAt: null,
      }),
    ).toBe("Return requested. If the store accepts it, $21.60 goes back to your card.");
  });
});
