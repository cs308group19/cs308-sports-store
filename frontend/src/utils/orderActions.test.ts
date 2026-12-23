import { describe, expect, it } from "vitest";
import { cancelledMessage, cancelQuestion, canCancel } from "./orderActions";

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
