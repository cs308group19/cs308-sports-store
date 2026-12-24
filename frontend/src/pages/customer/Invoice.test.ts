import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InvoiceHeading, InvoiceStatus, invoiceTotalLabel } from "./Invoice";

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

/** SCRUM-44 and SCRUM-46. The top of the page and the total's label say what happened to the order. */
describe("InvoiceHeading and the total's label", () => {
  const billedTo = { name: "Jamie Doe", email: "jamie@example.invalid", address: "Kadikoy" };
  const heading = (invoice: { status: string; paid: boolean }) =>
    renderToStaticMarkup(createElement(InvoiceHeading, { invoice: { ...invoice, billedTo } }));

  it("says the order was cancelled for a cancelled paid invoice, with TOTAL PAID", () => {
    const invoice = { status: "cancelled", paid: true };
    const html = heading(invoice);
    expect(html).toContain('<span class="eyebrow">Order cancelled</span><h1>Your order was cancelled</h1>');
    expect(html).not.toContain("success-mark");
    expect(html).not.toContain("Order confirmed");
    expect(html).not.toContain("Thanks");
    expect(invoiceTotalLabel(invoice)).toBe("TOTAL PAID");
  });

  it("says the order was cancelled for a cancelled unpaid invoice, with TOTAL", () => {
    const invoice = { status: "cancelled", paid: false };
    expect(heading(invoice)).toContain("Your order was cancelled");
    expect(heading(invoice)).not.toContain("success-mark");
    expect(invoiceTotalLabel(invoice)).toBe("TOTAL");
  });

  it("thanks the customer for a normal paid invoice, with TOTAL PAID", () => {
    const invoice = { status: "delivered", paid: true };
    const html = heading(invoice);
    expect(html).toContain('class="success-mark"');
    expect(html).toContain('<span class="eyebrow">Order confirmed</span><h1>Thanks, Jamie!</h1>');
    expect(invoiceTotalLabel(invoice)).toBe("TOTAL PAID");
  });
});
