import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { OrderHistoryLine } from "../../types/orderHistory";
import { CancelOrderControl, LineReturns } from "./Orders";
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
    expect(html).toContain("Cancel this order? Your payment of $51.20 will be refunded.");
    expect(html).toContain(">Yes, cancel order</button>");
    expect(html).toContain(">Keep order</button>");
    expect(html).not.toContain(">Cancel order</button>");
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
    expect(html).toContain("Return rejected: Used (1 × RET-1)");
    expect(html).toContain("Returns closed on January 1, 2027");
  });

  it("shows nothing for a line without returns before the deadline", () => {
    const html = renderToStaticMarkup(
      createElement(LineReturns, { order, line, now: new Date("2026-12-10T00:00:00.000Z") }),
    );
    expect(html).toBe("");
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
  });
});
