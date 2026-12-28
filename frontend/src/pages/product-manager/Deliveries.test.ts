import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Delivery } from "../../services/deliveryApi";
import { CustomerCell, DeliveryRefreshButton, OrderCell, ProductCell, ShippingCell } from "./Deliveries";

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

describe("Deliveries shipping cell", () => {
  const deliveryAddress = "123 Fast Lane, Istanbul";

  it("shows the shipping recipient separately from the buyer and keeps the address", () => {
    const delivery = { customerId: CUSTOMER_ID, customerName: "Ayse Yilmaz", deliveryRecipient: "Alara Yilmaz", deliveryAddress };
    const html = renderToStaticMarkup(createElement(
      "tr",
      null,
      createElement(CustomerCell, { delivery }),
      createElement(ShippingCell, { delivery }),
    ));

    expect(html).toContain("<b>Ayse Yilmaz</b>");
    expect(html).toContain(`<span>Ship to <b>Alara Yilmaz</b></span>${deliveryAddress}`);
  });

  it("shows the saved address when an older response has no recipient", () => {
    const html = renderToStaticMarkup(createElement(ShippingCell, { delivery: { deliveryAddress } }));

    expect(html).toContain(`>${deliveryAddress}</td>`);
    expect(html).not.toContain("Ship to");
  });
});

describe("Deliveries order invoice", () => {
  const order = { orderNumber: "RLY-42", invoice: { id: "9223372036854775807", invoiceNumber: "INV-42" } };

  it("shows the selected order's invoice with named preview and download actions", () => {
    const html = renderToStaticMarkup(createElement(OrderCell, {
      delivery: order, busy: false, preparing: false, onPdf: () => undefined,
    }));

    expect(html).toContain("<b>RLY-42</b><small>INV-42</small>");
    expect(html).toContain('aria-label="View PDF for INV-42 in a new tab"');
    expect(html).toContain('aria-label="Download PDF for INV-42"');
  });

  it.each([null, undefined])("keeps the order visible with no invoice actions when invoice is %j", (invoice) => {
    const html = renderToStaticMarkup(createElement(OrderCell, {
      delivery: { orderNumber: "RLY-42", invoice }, busy: false, preparing: false, onPdf: () => undefined,
    }));

    expect(html).toContain("<b>RLY-42</b><small>Invoice unavailable</small>");
    expect(html).not.toContain("<button");
  });

  it("announces preparation and shows an error with the actions enabled again after failure", () => {
    const renderCell = (busy: boolean, error?: string) => renderToStaticMarkup(createElement(OrderCell, {
      delivery: order, busy, preparing: busy, error, onPdf: () => undefined,
    }));
    const loading = renderCell(true);
    const failed = renderCell(false, "Invoice not found.");

    expect(loading.match(/disabled=""/g)).toHaveLength(2);
    expect(loading).toContain('<small role="status">Preparing PDF…</small>');
    expect(failed).not.toContain('disabled=""');
    expect(failed).toContain('<small role="alert">Invoice not found.</small>');
  });
});

describe("Deliveries refresh button", () => {
  const renderRefresh = (refreshing: boolean, saving: boolean) => renderToStaticMarkup(
    createElement(DeliveryRefreshButton, { refreshing, saving, onRefresh: () => undefined }),
  );

  it("keeps Refresh available when there is no pending delivery operation", () => {
    const html = renderRefresh(false, false);

    expect(html).toContain(">Refresh</button>");
    expect(html).not.toContain('disabled=""');
  });

  it("disables repeat requests and announces a pending refresh", () => {
    const html = renderRefresh(true, false);

    expect(html).toContain('disabled="">Refreshing…</button>');
    expect(html).toContain('role="status">Refreshing deliveries</span>');
  });

  it("disables refreshing while a status change is in progress", () => {
    const html = renderRefresh(false, true);

    expect(html).toContain('disabled="">Refresh</button>');
  });
});
