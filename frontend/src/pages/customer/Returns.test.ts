import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CustomerReturn } from "../../types/returns";
import { ReturnCard, ReturnsList } from "./Returns";

const request = (overrides: Partial<CustomerReturn> = {}): CustomerReturn => ({
  id: "5",
  returnNumber: "RET-BA3C0B357D40CDCA",
  orderId: "31",
  orderNumber: "RLY-31",
  orderStatus: "delivered",
  status: "requested",
  reason: "Too small",
  requestedAt: "2026-12-19T09:00:00.000Z",
  items: [
    {
      id: "8",
      orderItemId: "40",
      productId: "7",
      productName: "Nike Men White Egoli FG Sports Shoes",
      quantity: 1,
      unitPricePaid: 55,
      priceTotal: 55,
      taxShare: 4.4,
      refundAmount: 59.4,
    },
  ],
  itemsTotal: 55,
  taxTotal: 4.4,
  refundAmount: 59.4,
  refundedAt: null,
  rejectionReason: null,
  emailSentAt: null,
  ...overrides,
});

const list = (props: Partial<Parameters<typeof ReturnsList>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(ReturnsList, { returns: [], error: null, onRetry: vi.fn(), onOrders: vi.fn(), ...props }),
  );

/** SCRUM-45. My returns: every return of the customer with its status in words. */
describe("My returns", () => {
  it("shows a pending return with its products, refund, dates, reason, order and reference", () => {
    const html = renderToStaticMarkup(createElement(ReturnCard, { entry: request(), onOrders: vi.fn() }));
    expect(html).toContain('class="status return-badge orange-status">Return pending</span>');
    expect(html).toContain("Send the item back to RALLY. The refund is reviewed once the store receives it.");
    expect(html).toContain("Nike Men White Egoli FG Sports Shoes × 1");
    expect(html).toContain("Paid $55.00 each");
    expect(html).toContain("Refund total: $59.40");
    expect(html).toContain("includes $4.40 tax");
    expect(html).toContain("Requested December 19, 2026");
    expect(html).toContain("<b>Your reason:</b> Too small");
    expect(html).toMatch(/<button[^>]*>RLY-31<\/button>/);
    expect(html).toContain("Ref. RET-BA3C0B357D40CDCA");
  });

  it("tells two sizes of one product apart, and shows no size label without one", () => {
    const [line] = request().items;
    const items = [{ ...line!, size: "41" }, { ...line!, id: "9", size: "42" }, { ...line!, id: "10" }];
    const html = renderToStaticMarkup(createElement(ReturnCard, { entry: request({ items }), onOrders: vi.fn() }));
    expect(html).toContain("<small>Size 41 · Paid $55.00 each</small>");
    expect(html).toContain("<small>Size 42 · Paid $55.00 each</small>");
    expect(html).toContain("<small>Paid $55.00 each</small>");
  });

  it("says a received return waits for the rest of the order while an item is on its way", () => {
    const card = (orderStatus: "processing" | "delivered") =>
      renderToStaticMarkup(
        createElement(ReturnCard, { entry: request({ status: "received", orderStatus }), onOrders: vi.fn() }),
      );
    expect(card("processing")).toContain(
      "The store has it. The refund can be reviewed once the rest of your order is delivered.",
    );
    expect(card("delivered")).toContain("The store has it. The refund is being reviewed");
  });

  it("shows the refund date once refunded", () => {
    const html = renderToStaticMarkup(
      createElement(ReturnCard, {
        entry: request({ status: "refunded", refundedAt: "2026-12-19T12:00:00.000Z" }),
        onOrders: vi.fn(),
      }),
    );
    expect(html).toContain(">Refunded</span>");
    expect(html).toContain("$59.40 refunded on December 19, 2026");
  });

  it("shows the store's reason for a rejected return, and no refund total", () => {
    const html = renderToStaticMarkup(
      createElement(ReturnCard, {
        entry: request({ status: "rejected", rejectionReason: "The box was opened." }),
        onOrders: vi.fn(),
      }),
    );
    expect(html).toContain('class="status return-badge red">Return rejected</span>');
    expect(html).toContain("Reason from the store: The box was opened.");
    expect(html).not.toContain("Refund total");
  });

  const card = (entry: CustomerReturn) => renderToStaticMarkup(createElement(ReturnCard, { entry, onOrders: vi.fn() }));
  const emailed = '<small class="return-card-emailed">We emailed the details to you.</small>';

  it("says the details were emailed only once the refund or rejection email was sent", () => {
    const sentAt = "2026-12-19T09:00:05.000Z";
    expect(card(request({ status: "refunded", refundedAt: sentAt, emailSentAt: sentAt }))).toContain(emailed);
    expect(card(request({ status: "rejected", rejectionReason: "Used", emailSentAt: sentAt }))).toContain(emailed);
    expect(card(request({ status: "refunded", refundedAt: sentAt, emailSentAt: null }))).not.toContain("We emailed");
    expect(card(request({ status: "rejected", rejectionReason: "Used", emailSentAt: null }))).not.toContain(
      "We emailed",
    );
  });

  it("lists the returns in the order the server sends them (newest first)", () => {
    const html = list({ returns: [request({ id: "9", returnNumber: "RET-NEW" }), request({ id: "5", returnNumber: "RET-OLD" })] });
    expect(html.indexOf("RET-NEW")).toBeLessThan(html.indexOf("RET-OLD"));
    expect(html.match(/<article/g)).toHaveLength(2);
  });

  it("explains how to return something when there is nothing yet", () => {
    const html = list();
    expect(html).toContain("No returns yet.");
    expect(html).toContain("You can return delivered products within 30 days of purchase from My orders.");
    expect(html).toContain(">My orders</button>");
  });

  it("shows a loading state, then an error with Try again", () => {
    expect(list({ returns: null })).toContain("Loading your returns");
    expect(list({ returns: null })).toContain("order-skeleton");
    const failed = list({ returns: null, error: "Something went wrong while loading your orders. Please try again." });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain(">Try again</button>");
    expect(failed).not.toContain("Loading your returns");
  });
});
