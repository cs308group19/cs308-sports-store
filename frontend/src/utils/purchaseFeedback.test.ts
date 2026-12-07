import { describe, expect, it } from "vitest";
import type { CartView, CartViewItem } from "../types/models";
import { cartQuantityFeedback, consumePurchasedStock, rememberPurchasedStock } from "./purchaseFeedback";

function line(productId: string, quantity: number, stock: number): CartViewItem {
  return {
    productId,
    name: `Product ${productId}`,
    price: 40,
    imageUrl: null,
    stock,
    quantity,
    lineTotal: 40 * quantity,
  };
}

function cart(...items: CartViewItem[]): CartView {
  return { items, total: items.reduce((total, item) => total + item.lineTotal, 0) };
}

describe("cart quantity feedback", () => {
  it("highlights only the totals changed by the accepted quantity", () => {
    expect(cartQuantityFeedback(cart(line("12", 2, 9)), cart(line("12", 3, 9)), "12"))
      .toEqual({ productId: "12", amounts: ["subtotal", "tax", "total"] });
  });

  it("includes delivery when the new quantity earns free shipping", () => {
    expect(cartQuantityFeedback(cart(line("12", 1, 9)), cart(line("12", 2, 9)), "12"))
      .toEqual({ productId: "12", amounts: ["subtotal", "delivery", "tax", "total"] });
  });

  it("ignores unrelated changes and a missing target", () => {
    const before = cart(line("12", 1, 9), line("13", 1, 9));
    const after = cart(line("12", 1, 9), line("13", 2, 9));
    expect(cartQuantityFeedback(before, after, "12")).toBeNull();
    expect(cartQuantityFeedback(before, after, "14")).toBeNull();
  });
});

describe("post-purchase stock feedback", () => {
  it("consumes the stock change once per bought product, including zero stock", () => {
    const stock = new Map<string, number>();
    rememberPurchasedStock(stock, [line("12", 1, 1), line("13", 2, 6)]);

    expect(consumePurchasedStock(stock, { id: 14, stock: 0 })).toBe(false);
    expect(consumePurchasedStock(stock, { id: 12, stock: 0 })).toBe(true);
    expect(consumePurchasedStock(stock, { id: 12, stock: 5 })).toBe(false);
    expect(consumePurchasedStock(stock, { id: 13, stock: 4 })).toBe(true);
  });

  it("discards an unchanged baseline on the first fresh read", () => {
    const stock = new Map<string, number>();
    rememberPurchasedStock(stock, [line("12", 1, 6)]);
    expect(consumePurchasedStock(stock, { id: "12", stock: 6 })).toBe(false);
    expect(consumePurchasedStock(stock, { id: "12", stock: 3 })).toBe(false);
  });

  it("uses the latest cart stock when the same product is bought again", () => {
    const stock = new Map<string, number>();
    rememberPurchasedStock(stock, [line("12", 1, 6)]);
    rememberPurchasedStock(stock, [line("12", 1, 5)]);
    expect(consumePurchasedStock(stock, { id: "12", stock: 5 })).toBe(false);
  });
});
