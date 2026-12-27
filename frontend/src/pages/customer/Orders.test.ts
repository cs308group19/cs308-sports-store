import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { OrderHistoryLine } from "../../types/orderHistory";
import { canCancel, canReview } from "../../utils/orderActions";
import { canReturn } from "../../utils/returns";
import { CancelOrderControl, LineDeliveredLabel, LineReturns, OrderActionError, OrderActionNote } from "./Orders";
import { ReturnForm } from "./ReturnForm";

/** SCRUM-44. The Orders page offers a cancel only for a cancellable order, and asks first. */
describe("CancelOrderControl", () => {
  const order = { orderNumber: "RLY-31", total: 51.2, cancellable: true };
  const render = (props: Partial<Parameters<typeof CancelOrderControl>[0]> = {}) =>
    renderToStaticMarkup(
      createElement(CancelOrderControl, {
        order,
        confirming: false,
        busy: false,
        onAsk: vi.fn(),
        onConfirm: vi.fn(),
        onKeep: vi.fn(),
        ...props,
      }),
    );

  it("shows Cancel order when the order is cancellable", () => {
    expect(render()).toContain(">Cancel order</button>");
  });

  it("shows nothing when the order is not cancellable", () => {
    expect(render({ order: { ...order, cancellable: false } })).toBe("");
    expect(render({ order: { ...order, cancellable: false }, confirming: true })).toBe("");
  });

  it("asks on the page with the refund amount before cancelling", () => {
    const html = render({ confirming: true });
    expect(html).toContain("Cancel this order? If you paid for it, the full amount ($51.20) will be refunded.");
    expect(html).toContain(">Yes, cancel order</button>");
    expect(html).toContain(">Keep order</button>");
    expect(html).not.toContain(">Cancel order</button>");
  });

  it("puts the focus on Keep order, the safe answer", () => {
    expect(render({ confirming: true })).toMatch(/<button[^>]*autofocus=""[^>]*>Keep order<\/button>/);
    expect(render({ confirming: true }).match(/autofocus/g)).toHaveLength(1);
  });

  it("disables both answers while the cancel is being sent", () => {
    const html = render({ confirming: true, busy: true });
    expect(html).toContain("Cancelling...");
    expect(html.match(/disabled=""/g)).toHaveLength(2);
  });
});

/** SCRUM-45. Returns under each product, and the return form that lists only returnable lines. */
describe("returns on the Orders page", () => {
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
  const order = {
    orderNumber: "RLY-31",
    status: "delivered" as const,
    returnDeadline: "2026-12-31T21:00:00.000Z",
    items: [line, { ...line, id: 41, name: "Cap", returnableQuantity: 0 }],
  };

  it("lists each return of a line and says when returns closed", () => {
    const html = renderToStaticMarkup(
      createElement(LineReturns, {
        order,
        line: {
          ...line,
          returns: [
            {
              id: "5",
              returnNumber: "RET-1",
              status: "rejected",
              quantity: 1,
              priceTotal: 20,
              taxShare: 1.6,
              refundAmount: 21.6,
              refundedAt: null,
              rejectionReason: "Used",
            },
          ],
        },
        now: new Date("2027-01-02T00:00:00.000Z"),
      }),
    );
    expect(html).toContain('class="status return-badge red">Return rejected</span>');
    expect(html).toContain("Reason from the store: Used");
    expect(html).not.toContain("Refund for this item");
    expect(html).toContain("1 item · includes $1.60 tax · Ref. RET-1");
    expect(html).toContain("Returns closed on December 31, 2026");
  });

  it("shows a pending return as a badge, what happens next, this item's refund and a small reference", () => {
    const html = renderToStaticMarkup(
      createElement(LineReturns, {
        order,
        line: {
          ...line,
          returns: [
            {
              id: "6",
              returnNumber: "RET-BA3C0B357D40CDCA",
              status: "requested",
              quantity: 2,
              priceTotal: 40,
              taxShare: 3.2,
              refundAmount: 43.2,
              refundedAt: null,
              rejectionReason: null,
            },
          ],
        },
        now: new Date("2026-12-10T00:00:00.000Z"),
      }),
    );
    expect(html).toContain('class="status return-badge orange-status">Return pending</span>');
    expect(html).toContain("Send the item back to RALLY. The refund is reviewed once the store receives it.");
    expect(html).toContain("Refund for this item: $43.20");
    expect(html).toContain(
      '<small class="line-return-details">2 items · includes $3.20 tax · Ref. RET-BA3C0B357D40CDCA</small>',
    );
    // The reference is only in the small print, and there is no "a × b + c = d" any more.
    expect(html.match(/RET-BA3C0B357D40CDCA/g)).toHaveLength(1);
    expect(html).not.toMatch(/ [×=+] /);
  });

  it("says a received return waits for the rest of the order while an item is on its way", () => {
    const received = {
      id: "7",
      returnNumber: "RET-2",
      status: "received" as const,
      quantity: 1,
      priceTotal: 20,
      taxShare: 1.6,
      refundAmount: 21.6,
      refundedAt: null,
      rejectionReason: null,
    };
    const render = (status: "processing" | "delivered") =>
      renderToStaticMarkup(
        createElement(LineReturns, {
          order: { ...order, status },
          line: { ...line, returns: [received] },
          now: new Date("2026-12-10T00:00:00.000Z"),
        }),
      );
    expect(render("processing")).toContain(
      "The store has it. The refund can be reviewed once the rest of your order is delivered.",
    );
    expect(render("delivered")).toContain("The store has it. The refund is being reviewed");
  });

  it("shows nothing for a line without returns before the deadline", () => {
    const html = renderToStaticMarkup(
      createElement(LineReturns, { order, line, now: new Date("2026-12-10T00:00:00.000Z") }),
    );
    expect(html).toBe("");
  });

  it("offers no Cancel, Return or review on a cancelled order", () => {
    const cancelled = { status: "cancelled" as const, cancellable: false };
    // The server sends a cancelled order with nothing delivered and nothing returnable.
    const cancelledLine = { ...line, delivered: false, returnableQuantity: 0 };
    expect(canCancel(cancelled)).toBe(false);
    expect(canReturn(cancelledLine)).toBe(false);
    expect(canReview(cancelled, cancelledLine)).toBe(false);
    // Even a line marked delivered gets no review button once its order is cancelled.
    expect(canReview(cancelled, line)).toBe(false);
    expect(canReview({ status: "delivered" }, line)).toBe(true);
    expect(canReview({ status: "delivered" }, { ...line, review: { rating: 4, hasComment: true, commentStatus: "pending" } })).toBe(
      false,
    );
  });

  it("lists only the lines that can be returned, with a quantity for the ticked one", () => {
    const html = renderToStaticMarkup(
      createElement(ReturnForm, {
        order,
        draft: { chosen: { "40": "1" }, reason: "" },
        busy: false,
        error: null,
        onChange: vi.fn(),
        onSubmit: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(html).toContain("Ball");
    expect(html).not.toContain("Cap");
    expect(html).toContain("up to 2");
    expect(html.match(/<option/g)).toHaveLength(2);
    expect(html).toContain(">Request return</button>");
    expect(html).toContain(
      "Refunds are the price you paid plus its share of the tax; delivery is not refunded. The sales manager decides once the store has the items back and the whole order is delivered.",
    );
    // The heading can take the focus when the form opens (the effect itself is not unit-tested).
    expect(html).toContain('<h3 tabindex="-1">Return items</h3>');
  });

  it("tells two sizes of one product apart in the return form, and shows no size label without one", () => {
    const items = [{ ...line, size: "41" }, { ...line, id: "50", size: "42" }, { ...line, id: "51" }];
    const html = renderToStaticMarkup(
      createElement(ReturnForm, {
        order: { ...order, items },
        draft: { chosen: {}, reason: "" },
        busy: false,
        error: null,
        onChange: vi.fn(),
        onSubmit: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(html).toContain("<small>Size 41 · Paid");
    expect(html).toContain("<small>Size 42 · Paid");
    expect(html).toContain("<small>Paid");
  });
});

/** SCRUM-44. A failed cancel keeps its reason on screen, and a partly shipped order says why it cannot be cancelled. */
describe("the order's action note", () => {
  const note = (order: { status: "processing" | "in_transit" | "delivered" | "cancelled"; cancellable: boolean }, error: string | null) =>
    renderToStaticMarkup(createElement(OrderActionNote, { order, error }));
  const shipped = "This order can no longer be cancelled because an item has already shipped.";

  it("shows a failed action's reason as an alert", () => {
    expect(renderToStaticMarkup(createElement(OrderActionError, { message: "An item has just shipped." }))).toBe(
      '<p role="alert" class="return-form-error">An item has just shipped.</p>',
    );
  });

  it("says why a processing order has no Cancel order", () => {
    expect(note({ status: "processing", cancellable: false }, null)).toBe(
      `<small class="order-cancel-blocked">${shipped}</small>`,
    );
  });

  it("shows only the error when a cancel just failed on that order", () => {
    const html = note({ status: "processing", cancellable: false }, "An item has just shipped.");
    expect(html).toContain('role="alert"');
    expect(html).toContain("An item has just shipped.");
    expect(html).not.toContain(shipped);
  });

  it("shows no error under an order that is already cancelled", () => {
    // Cancelled in another tab: the second "Yes, cancel order" answers 409, but the card says Cancelled.
    expect(note({ status: "cancelled", cancellable: false }, "This order is already cancelled.")).toBe("");
    const html = note({ status: "in_transit", cancellable: false }, "This order has already shipped.");
    expect(html).toContain('role="alert"');
    expect(html).toContain("This order has already shipped.");
  });

  it("says nothing for a cancellable order, or one that is no longer processing", () => {
    expect(note({ status: "processing", cancellable: true }, null)).toBe("");
    expect(note({ status: "in_transit", cancellable: false }, null)).toBe("");
    expect(note({ status: "delivered", cancellable: false }, null)).toBe("");
  });

  it("labels a line Delivered only while the rest of the order is on its way", () => {
    const label = (status: "processing" | "in_transit" | "delivered" | "cancelled", delivered: boolean) =>
      renderToStaticMarkup(createElement(LineDeliveredLabel, { order: { status }, line: { delivered } }));
    expect(label("processing", true)).toBe('<span class="status return-badge green line-delivered">Delivered</span>');
    expect(label("in_transit", true)).toContain(">Delivered<");
    expect(label("delivered", true)).toBe("");
    expect(label("processing", false)).toBe("");
  });
});
