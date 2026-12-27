import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Delivery } from "../../services/deliveryApi";
import { CustomerCell, ProductCell } from "./Deliveries";

const CUSTOMER_ID = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";

function render(customer: Pick<Delivery, "customerName" | "customerEmail">) {
  const delivery = { customerId: CUSTOMER_ID, ...customer };
  return renderToStaticMarkup(
    createElement(
      "table",
      null,
      createElement("tbody", null, createElement("tr", null, createElement(CustomerCell, { delivery }))),
    ),
  );
}

/** SCRUM-127. The Customer column of the product manager's deliveries. */
describe("Deliveries customer cell", () => {
  it("shows the name in bold, the email under it and the short ID in small text", () => {
    const html = render({ customerName: "Ayse Yilmaz", customerEmail: "ayse@example.com" });

    expect(html).toContain(
      `<td title="${CUSTOMER_ID}"><span class="delivery-customer">` +
        "<b>Ayse Yilmaz</b><span>ayse@example.com</span><small>1b9d6bcd</small></span></td>",
    );
  });

  it.each([
    ["null", { customerName: null, customerEmail: null }],
    ["missing", {}],
  ])("falls back to the short ID when the name is %s, with the full ID in the tooltip", (_label, customer) => {
    const html = render(customer);

    expect(html).toContain(`<td title="${CUSTOMER_ID}">1b9d6bcd</td>`);
    expect(html).not.toContain("<b>");
  });
});

describe("Deliveries product cell", () => {
  it("distinguishes same-name products by their full IDs", () => {
    const productName = "Training Ball";
    const productIds = [788134206, "9223372036854775807"];
    const html = renderToStaticMarkup(
      createElement(
        "table",
        null,
        createElement(
          "tbody",
          null,
          productIds.map((productId) =>
            createElement(
              "tr",
              { key: productId },
              createElement(ProductCell, { delivery: { productId, productName } }),
            ),
          ),
        ),
      ),
    );

    for (const productId of productIds) {
      expect(html).toContain(`<span>${productName}</span><small>ID ${productId}</small>`);
    }
  });

  it("tells two sizes of one product apart, and shows no size label without one", () => {
    const cell = (size?: string) =>
      renderToStaticMarkup(
        createElement(
          "table",
          null,
          createElement(
            "tbody",
            null,
            createElement(
              "tr",
              null,
              createElement(ProductCell, { delivery: { productId: 7, productName: "Court shoe", size } }),
            ),
          ),
        ),
      );
    expect(cell("41")).toContain('<span>Court shoe</span><b class="delivery-size">Size 41</b><small>ID 7</small>');
    expect(cell("42")).toContain("Size 42");
    expect(cell()).not.toContain("Size");
  });
});
