import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InvoiceStatus } from "./Invoice";

const status = (invoice: { paid: boolean; status: string }) =>
  renderToStaticMarkup(createElement(InvoiceStatus, { invoice }));

/** SCRUM-44. The customer's invoice page marks a cancelled order. */
describe("InvoiceStatus", () => {
  it("shows PAID only for a paid order that was not cancelled", () => {
    const html = status({ paid: true, status: "delivered" });
    expect(html).toContain('<span class="status green invoice-paid">PAID</span>');
    expect(html).not.toContain("CANCELLED");
    expect(html).not.toContain("cancelled and refunded");
  });

  it("shows a red CANCELLED next to PAID and says the order was refunded", () => {
    const html = status({ paid: true, status: "cancelled" });
    expect(html).toContain(
      '<span class="invoice-pills"><span class="status green invoice-paid">PAID</span><span class="status red invoice-cancelled">CANCELLED</span></span>',
    );
    expect(html).toContain('<span class="invoice-cancelled-note">This order was cancelled and refunded.</span>');
  });

  it("says no payment was taken for a cancelled order that was never paid", () => {
    const html = status({ paid: false, status: "cancelled" });
    expect(html).toContain('<span class="status red invoice-cancelled">CANCELLED</span>');
    expect(html).not.toContain("PAID");
    expect(html).toContain('<span class="invoice-cancelled-note">This order was cancelled. No payment was taken.</span>');
    expect(html).not.toContain("refunded");
  });

  it("shows nothing for an unpaid order that is still open", () => {
    expect(status({ paid: false, status: "processing" })).toBe("");
  });
});
