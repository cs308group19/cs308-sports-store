import { describe, expect, it } from "vitest";
import type { OrderHistoryItem, OrderHistoryLine, OrderHistoryReturn } from "../types/orderHistory";
import {
  buildReturnRequest,
  canReturn,
  requestedMessage,
  returnableLines,
  returnsClosedText,
  returnStatusText,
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
    expect(returnsClosedText(order, line, after)).toBe("Returns closed on January 1, 2027");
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
    [{ status: "requested" }, "Return requested (1 × RET-1: $20.00 + tax $1.60 = $21.60)"],
    [{ status: "received" }, "Return received by the store (1 × RET-1: $20.00 + tax $1.60 = $21.60)"],
    [
      { status: "refunded", refundedAt: "2026-12-05T10:00:00.000Z" },
      "Refunded $21.60 on December 5, 2026 (1 × RET-1: $20.00 + tax $1.60 = $21.60)",
    ],
    [{ status: "rejected", rejectionReason: "Used" }, "Return rejected: Used (1 × RET-1)"],
  ] as const)("describes a return %o", (change, text) => {
    expect(returnStatusText({ ...entry, ...change })).toBe(text);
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

  it("tells the customer the amount the server saved", () => {
    expect(
      requestedMessage({
        id: "1",
        returnNumber: "RET-1",
        orderId: "31",
        orderNumber: "RLY-31",
        status: "requested",
        reason: "x",
        requestedAt: "2026-12-02T10:00:00.000Z",
        items: [],
        itemsTotal: 20,
        taxTotal: 1.6,
        refundAmount: 21.6,
        refundedAt: null,
        rejectionReason: null,
      }),
    ).toBe("Return RET-1 requested. $21.60 will be refunded once the sales manager approves it.");
  });
});
