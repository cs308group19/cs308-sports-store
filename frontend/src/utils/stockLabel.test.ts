import { describe, expect, it } from "vitest";
import { isLowStock, stockLabel } from "./stockLabel";

describe("stockLabel", () => {
  it.each([
    { stock: 0, label: "Out of stock", lowStock: false },
    { stock: 1, label: "Only 1 left", lowStock: true },
    { stock: 2, label: "Only 2 left", lowStock: true },
    { stock: 3, label: "Only 3 left", lowStock: true },
    { stock: 4, label: "4 in stock", lowStock: false },
    { stock: 21, label: "21 in stock", lowStock: false },
  ])("shows $label for stock $stock", ({ stock, label, lowStock }) => {
    expect(stockLabel(stock)).toBe(label);
    expect(isLowStock(stock)).toBe(lowStock);
  });
});
