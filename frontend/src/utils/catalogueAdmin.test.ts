import { describe, expect, it } from "vitest";
import type { StaffProduct } from "../services/catalogueAdminApi";
import {
  parseMoney,
  productStatus,
  type ProductFormValues,
  readProductForm,
  readStockChange,
  replaceProduct,
  stockSummary,
} from "./catalogueAdmin";

const form = (overrides: Partial<ProductFormValues> = {}): ProductFormValues => ({
  sku: " RLY-P-0009 ",
  name: "Trail Runner",
  model: "TR-25",
  serialNumber: "R-90872",
  description: "Grippy outsole",
  categoryId: "3",
  stock: "12",
  price: "129.90",
  cost: "",
  warrantyStatus: "active",
  warrantyTerm: "",
  distributor: "Rally Sports",
  imageUrl: "",
  ...overrides,
});

const product = (overrides: Partial<StaffProduct> = {}): StaffProduct => ({
  id: 1,
  sku: "A",
  name: "A",
  model: "A",
  serialNumber: "A",
  description: "A",
  categoryId: 1,
  categoryName: "Running",
  price: 10,
  cost: null,
  stock: 10,
  warrantyStatus: "active",
  warrantyTerm: "24 months",
  distributor: "Rally",
  imageUrl: null,
  isActive: true,
  ...overrides,
});

describe("readProductForm (SCRUM-36)", () => {
  it("builds the request with every required property and no empty optional ones", () => {
    expect(readProductForm(form())).toEqual({
      ok: true,
      product: {
        sku: "RLY-P-0009",
        name: "Trail Runner",
        model: "TR-25",
        serialNumber: "R-90872",
        description: "Grippy outsole",
        categoryId: "3",
        stock: 12,
        price: 129.9,
        warrantyStatus: "active",
        distributor: "Rally Sports",
      },
    });
  });

  it("includes the optional cost, warranty term and photo when they are filled in", () => {
    const result = readProductForm(
      form({ cost: "64,95", warrantyTerm: "12 months", imageUrl: "https://cdn.example/p.webp" }),
    );
    expect(result).toMatchObject({
      ok: true,
      product: { cost: 64.95, warrantyTerm: "12 months", imageUrl: "https://cdn.example/p.webp" },
    });
  });

  it.each(["0", "0.00"])("rejects a selling price of %s", (price) => {
    expect(readProductForm(form({ price }))).toEqual({
      ok: false,
      errors: ["Price must be at least 0.01, with at most two decimals."],
    });
  });

  it("accepts the minimum selling price and keeps the cost optional", () => {
    const result = readProductForm(form({ price: "0.01" }));
    expect(result).toMatchObject({ ok: true, product: { price: 0.01 } });
    expect(result).not.toHaveProperty("product.cost");
  });

  it("accepts the minimum selling price with an explicit zero cost", () => {
    expect(readProductForm(form({ price: "0.01", cost: "0" }))).toMatchObject({
      ok: true,
      product: { price: 0.01, cost: 0 },
    });
  });

  it("lists every problem at once", () => {
    const result = readProductForm(
      form({ name: " ", categoryId: "", stock: "-1", price: "9.999", cost: "abc", imageUrl: "ftp://x" }),
    );
    expect(result).toEqual({
      ok: false,
      errors: [
        "Product name is required.",
        "Choose a category.",
        "Stock must be a whole number, 0 or more.",
        "Price must be at least 0.01, with at most two decimals.",
        "Cost must be 0 or more, with at most two decimals.",
        "Image URL must start with https:// or /.",
      ],
    });
  });
});

describe("parseMoney", () => {
  it.each([
    ["10", 10],
    ["10.5", 10.5],
    ["10,25", 10.25],
    ["0", 0],
  ])("reads %j as %s", (raw, value) => {
    expect(parseMoney(raw)).toBe(value);
  });

  it.each(["", "-1", "1.234", "1e3", "ten"])("refuses %j", (raw) => {
    expect(parseMoney(raw)).toBeNull();
  });
});

describe("readStockChange (SCRUM-37)", () => {
  it.each([
    ["5", 5],
    [" 3 ", 3],
    ["-2", -2],
  ])("reads %j as %s", (raw, value) => {
    expect(readStockChange(raw)).toBe(value);
  });

  it.each(["", "0", "1.5", "two"])("refuses %j", (raw) => {
    expect(readStockChange(raw)).toBeNull();
  });
});

describe("stock summary and status", () => {
  it("counts active, low and out-of-stock products, leaving archived ones out", () => {
    expect(
      stockSummary([
        product({ stock: 20 }),
        product({ stock: 5 }),
        product({ stock: 0 }),
        product({ stock: 0, isActive: false }),
      ]),
    ).toEqual({ active: 3, lowStock: 1, outOfStock: 1 });
  });

  it.each([
    [{ isActive: false }, "Archived"],
    [{ stock: 0 }, "Out of stock"],
    [{ stock: 5 }, "Low stock"],
    [{ stock: 6 }, "Active"],
  ])("shows %o as %s", (overrides, label) => {
    expect(productStatus(product(overrides)).label).toBe(label);
  });
});

describe("replaceProduct", () => {
  it("swaps the saved version in place and adds a new product on top", () => {
    const list = [product({ id: 1, stock: 3 }), product({ id: 2 })];
    expect(replaceProduct(list, product({ id: 1, stock: 8 })).map((p) => [p.id, p.stock])).toEqual([
      [1, 8],
      [2, 10],
    ]);
    expect(replaceProduct(list, product({ id: 3 })).map((p) => p.id)).toEqual([3, 1, 2]);
  });
});
