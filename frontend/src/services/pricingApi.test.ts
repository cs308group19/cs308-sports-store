import { beforeEach, describe, expect, it, vi } from "vitest";

/** SCRUM-38. The sales manager's price list talks to the three staff pricing routes. */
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

const { applyDiscount, fetchPricing, pricingErrorMessage, updatePricing } = await import("./pricingApi");
const { ApiError } = await import("../lib/api");

beforeEach(() => {
  apiFetch.mockReset();
  apiFetch.mockResolvedValue([]);
});

describe("pricingApi", () => {
  it("loads the price list for the signed-in manager", async () => {
    await fetchPricing("manager");
    expect(apiFetch).toHaveBeenCalledWith("/staff/pricing", { expectedUserId: "manager" });
  });

  it("patches one product with only the changed fields", async () => {
    await updatePricing("7", { discountRate: 15 }, "manager");
    expect(apiFetch).toHaveBeenCalledWith("/staff/pricing/7", {
      method: "PATCH",
      body: { discountRate: 15 },
      expectedUserId: "manager",
    });
  });

  it("keeps a path-like id inside the product URL", async () => {
    await updatePricing("7/discount", { price: 10 }, "manager");
    expect(apiFetch.mock.calls[0][0]).toBe("/staff/pricing/7%2Fdiscount");
  });

  it("posts one discount for several products", async () => {
    await applyDiscount(["1", "2"], 0, "manager");
    expect(apiFetch).toHaveBeenCalledWith("/staff/pricing/discount", {
      method: "POST",
      body: { productIds: ["1", "2"], discountRate: 0 },
      expectedUserId: "manager",
    });
  });

  it("shows the server's message, or a plain one for an unknown failure", () => {
    expect(pricingErrorMessage(new ApiError(404, "Product not found."), "x")).toBe("Product not found.");
    expect(pricingErrorMessage(new Error("boom"), "Please try again.")).toBe("Please try again.");
  });
});
