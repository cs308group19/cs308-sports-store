import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Invoices } from "./Invoices";

vi.mock("../../services/invoiceApi", () => ({
  fetchStaffInvoices: vi.fn(),
  fetchStaffInvoicePdf: vi.fn(),
  invoiceErrorMessage: vi.fn(),
}));

describe("Staff invoice dashboard (SCRUM-41)", () => {
  it.each([["sales", "Invoices"], ["product", "Product invoices"]] as const)(
    "shows date controls on the %s dashboard",
    (manager, title) => {
      const html = renderToStaticMarkup(createElement(Invoices, { manager, userId: "manager", notify: vi.fn() }));
      expect(html).toContain(`<h1>${title}</h1>`);
      expect(html.match(/type="date"/g)).toHaveLength(2);
      expect(html).toContain("Find invoices");
      expect(html).toContain("Both dates are included in Istanbul time.");
      expect(html).not.toContain("<table");
    },
  );
});
