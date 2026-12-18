import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PricingDraft, PricingProduct } from "../../utils/pricing";
import { Pricing, PricingRow } from "./Pricing";

vi.mock("../../services/pricingApi", () => ({
  fetchPricing: vi.fn(() => new Promise(() => {})),
  updatePricing: vi.fn(),
  applyDiscount: vi.fn(),
  pricingErrorMessage: vi.fn(),
}));

const product: PricingProduct = {
  id: "1",
  name: "Trail Shoe",
  model: "TS-1",
  category: "Running",
  stock: 4,
  isActive: true,
  price: 19.99,
  discountRate: 0,
  salePrice: 19.99,
  cost: 9,
};

function row(draft?: PricingDraft, overrides: Partial<PricingProduct> = {}) {
  const html = renderToStaticMarkup(
    createElement(
      "table",
      null,
      createElement(
        "tbody",
        null,
        createElement(PricingRow, {
          product: { ...product, ...overrides },
          draft,
          selected: false,
          busy: false,
          onSelect: vi.fn(),
          onDraft: vi.fn(),
          onSave: vi.fn(),
        }),
      ),
    ),
  );
  const save = /<button[^>]*aria-label="Save Trail Shoe \(TS-1\)"[^>]*>/.exec(html)?.[0] ?? "";
  return { html, saveDisabled: save.includes("disabled") };
}

describe("Prices & discounts page (SCRUM-38)", () => {
  it("shows its title and a loading state, not the planned notice", () => {
    const html = renderToStaticMarkup(createElement(Pricing, { notify: vi.fn(), userId: "manager" }));
    expect(html).toContain("<h1>Prices &amp; discounts</h1>");
    expect(html).toContain("Loading the price list");
    expect(html).not.toContain("SCRUM-38");
  });

  it("disables Save for an unchanged row", () => {
    expect(row().saveDisabled).toBe(true);
  });

  it("disables Save for an invalid row", () => {
    expect(row({ price: "0" }).saveDisabled).toBe(true);
    expect(row({ discountRate: "100" }).saveDisabled).toBe(true);
  });

  it("enables Save for a valid change and previews the sale price with the old price crossed out", () => {
    const { html, saveDisabled } = row({ discountRate: "50" });
    expect(saveDisabled).toBe(false);
    expect(html).toContain('<s><span class="sr-only">Was </span>$19.99</s><b>$10.00</b>');
  });

  it("shows no crossed-out price without a discount", () => {
    expect(row().html).not.toContain("<s>");
  });

  it("marks a product that is not in the shop", () => {
    expect(row(undefined, { isActive: false }).html).toContain("Not in shop");
  });
});
