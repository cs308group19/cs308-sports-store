import { describe, expect, it } from "vitest";
import {
  matchesSearch,
  parseDiscountRate,
  parsePrice,
  type PricingProduct,
  rowState,
  salePrice,
  savedMessage,
} from "./pricing";

const product = (overrides: Partial<PricingProduct> = {}): PricingProduct => ({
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
  ...overrides,
});

describe("salePrice (SCRUM-38), the same rounding as the catalogue", () => {
  it.each([
    [19.99, 50, 10],
    [0.05, 1, 0.05],
    [0.05, 20, 0.04],
    [0.05, 60, 0.02],
    [100, 12.5, 87.5],
    [19.99, 20, 15.99],
    [1_000_000, 99, 10_000],
    [42, 0, 42],
  ])("%s at %s%% is %s", (price, rate, expected) => {
    expect(salePrice(price, rate)).toBe(expected);
  });
});

describe("price and discount inputs", () => {
  it.each(["0.01", "10", "10.5", " 25.99 ", "1000000"])("accepts the price %j", (text) => {
    expect(parsePrice(text)).not.toBeNull();
  });

  it.each(["", "0", "0.001", "10.555", "-1", "1e3", "1000000.01", "abc", "10,5"])("rejects the price %j", (text) => {
    expect(parsePrice(text)).toBeNull();
  });

  it.each(["0", "12.5", "99"])("accepts the discount %j", (text) => {
    expect(parseDiscountRate(text)).not.toBeNull();
  });

  it.each(["100", "99.01", "-5", "5.555", ""])("rejects the discount %j", (text) => {
    expect(parseDiscountRate(text)).toBeNull();
  });
});

describe("rowState", () => {
  it("cannot be saved while unchanged", () => {
    const row = rowState(product());
    expect(row).toMatchObject({ priceText: "19.99", rateText: "0", canSave: false, change: null, preview: 19.99 });
  });

  it("cannot be saved when the typed value equals the saved one", () => {
    expect(rowState(product(), { price: "19.990" }).canSave).toBe(false);
    expect(rowState(product(), { price: "19.99", discountRate: "0.0" }).canSave).toBe(false);
  });

  it("cannot be saved with an invalid value, even next to a valid change", () => {
    const row = rowState(product(), { price: "25", discountRate: "100" });
    expect(row.valid).toBe(false);
    expect(row.canSave).toBe(false);
    expect(row.preview).toBeNull();
  });

  it("sends only the fields that changed", () => {
    expect(rowState(product(), { discountRate: "50" })).toMatchObject({
      canSave: true,
      change: { discountRate: 50 },
      preview: 10,
    });
    expect(rowState(product({ discountRate: 10 }), { price: "30", discountRate: "10" }).change).toEqual({ price: 30 });
  });
});

describe("search and messages", () => {
  it("matches the name or the model, ignoring case", () => {
    expect(matchesSearch(product(), "trail")).toBe(true);
    expect(matchesSearch(product(), "ts-1")).toBe(true);
    expect(matchesSearch(product(), "  ")).toBe(true);
    expect(matchesSearch(product(), "ball")).toBe(false);
  });

  it("confirms the save without claiming that customers were notified", () => {
    expect(savedMessage({ discountRate: 20 }, [product(), product({ id: "2" })])).toBe("Discount saved on 2 products.");
    expect(savedMessage({ discountRate: 20 }, [product()])).toBe("Discount saved.");
    expect(savedMessage({ discountRate: 20 }, [product({ isActive: false })])).toBe("Discount saved.");
    expect(savedMessage({ discountRate: 0 }, [product(), product({ id: "2" })])).toBe("Discount removed from 2 products.");
    expect(savedMessage({ price: 10 }, [product()])).toBe("Price saved.");
  });
});
