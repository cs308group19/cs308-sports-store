import { beforeEach, describe, expect, it, vi } from "vitest";

/** SCRUM-36 and SCRUM-37. Which endpoints the product management page calls. */
const apiFetch = vi.fn();

vi.mock("../lib/api", () => ({
  apiFetch,
  ApiError: class ApiError extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));

const api = await import("./catalogueAdminApi");
const { ApiError } = await import("../lib/api");

beforeEach(() => {
  apiFetch.mockReset();
  apiFetch.mockResolvedValue([]);
});

describe("catalogue admin API", () => {
  it("loads products and categories from the staff routes", async () => {
    await api.fetchStaffProducts();
    await api.fetchStaffCategories();
    expect(apiFetch).toHaveBeenNthCalledWith(1, "/staff/products");
    expect(apiFetch).toHaveBeenNthCalledWith(2, "/staff/categories");
  });

  it("posts a new product", async () => {
    const product = {
      sku: "RLY-P-0009",
      name: "Trail Runner",
      model: "TR-25",
      serialNumber: "R-1",
      description: "Grippy",
      categoryId: "3",
      stock: 2,
      price: 99.9,
      warrantyStatus: "active" as const,
      distributor: "Rally",
    };
    await api.createProduct(product);
    expect(apiFetch).toHaveBeenCalledWith("/staff/products", { method: "POST", body: product });
  });

  it("sends a stock change, negative to take stock away", async () => {
    await api.changeStock(12, -3);
    expect(apiFetch).toHaveBeenCalledWith("/staff/products/12/stock", {
      method: "PATCH",
      body: { change: -3 },
    });
  });

  it("archives with DELETE and keeps a large id exact", async () => {
    await api.archiveProduct("9007199254740993");
    await api.archiveCategory(4);
    expect(apiFetch).toHaveBeenNthCalledWith(1, "/staff/products/9007199254740993", {
      method: "DELETE",
    });
    expect(apiFetch).toHaveBeenNthCalledWith(2, "/staff/categories/4", { method: "DELETE" });
  });

  it("sends a category description only when there is one", async () => {
    await api.createCategory("Cycling");
    await api.createCategory("Tennis", "Rackets and balls");
    expect(apiFetch).toHaveBeenNthCalledWith(1, "/staff/categories", {
      method: "POST",
      body: { name: "Cycling" },
    });
    expect(apiFetch).toHaveBeenNthCalledWith(2, "/staff/categories", {
      method: "POST",
      body: { name: "Tennis", description: "Rackets and balls" },
    });
  });

  it("shows the server's message, or a general one", () => {
    expect(
      api.catalogueErrorMessage(new ApiError(409, "Stock cannot go below 0. There are only 2 in stock.")),
    ).toBe("Stock cannot go below 0. There are only 2 in stock.");
    expect(api.catalogueErrorMessage(new Error("boom"))).toBe(
      "Something went wrong with the catalogue. Please try again.",
    );
  });
});
