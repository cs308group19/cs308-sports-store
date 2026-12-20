import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CancelOrderControl } from "./Orders";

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

  it("disables both answers while the cancel is being sent", () => {
    const html = render({ confirming: true, busy: true });
    expect(html).toContain("Cancelling...");
    expect(html.match(/disabled=""/g)).toHaveLength(2);
  });
});
