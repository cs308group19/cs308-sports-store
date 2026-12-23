import { describe, expect, it } from "vitest";
import { cancelBlockedText, cancelledMessage, cancelQuestion, canCancel, deliveredBeforeOrder } from "./orderActions";

/** SCRUM-44. The cancel button follows the server's `cancellable` field. */
describe("order actions", () => {
  it("offers a cancel only when the server says the order is cancellable", () => {
    expect(canCancel({ cancellable: true })).toBe(true);
    expect(canCancel({ cancellable: false })).toBe(false);
  });

  it("asks before cancelling, with the amount that will be refunded if it was paid", () => {
    expect(cancelQuestion({ total: 51.2 })).toBe(
      "Cancel this order? If you paid for it, the full amount ($51.20) will be refunded.",
    );
  });

  const result = {
    id: "31",
    orderNumber: "RLY-31",
    status: "cancelled" as const,
    cancelledAt: "2026-12-02T10:00:00.000Z",
    refundedAmount: 51.2,
  };

  it("claims a refund in the toast only when the server recorded it", () => {
    expect(cancelledMessage({ ...result, paymentStatus: "refunded" })).toBe(
      "Order RLY-31 was cancelled. Your payment of $51.20 was refunded.",
    );
    expect(cancelledMessage({ ...result, refundedAmount: 0, paymentStatus: null })).toBe(
      "Order RLY-31 was cancelled.",
    );
  });

  it("claims no refund when the server refunded nothing, whatever the payment status says", () => {
    expect(cancelledMessage({ ...result, refundedAmount: 0, paymentStatus: "refunded" })).toBe(
      "Order RLY-31 was cancelled.",
    );
  });
});

/** SCRUM-44. Why a processing order cannot be cancelled, and which lines have already arrived. */
describe("cancel blocked and early deliveries", () => {
  it("explains a processing order that is not cancellable, and nothing else", () => {
    expect(cancelBlockedText({ status: "processing", cancellable: false })).toBe(
      "This order can no longer be cancelled because an item has already shipped.",
    );
    expect(cancelBlockedText({ status: "processing", cancellable: true })).toBeNull();
    expect(cancelBlockedText({ status: "in_transit", cancellable: false })).toBeNull();
    expect(cancelBlockedText({ status: "cancelled", cancellable: false })).toBeNull();
  });

  it("marks a delivered line only while the order is not delivered", () => {
    expect(deliveredBeforeOrder({ status: "processing" }, { delivered: true })).toBe(true);
    expect(deliveredBeforeOrder({ status: "in_transit" }, { delivered: true })).toBe(true);
    expect(deliveredBeforeOrder({ status: "delivered" }, { delivered: true })).toBe(false);
    expect(deliveredBeforeOrder({ status: "cancelled" }, { delivered: true })).toBe(false);
    expect(deliveredBeforeOrder({ status: "processing" }, { delivered: false })).toBe(false);
  });
});
