import { beforeEach, describe, expect, it, vi } from "vitest";

/** SCRUM-27. The order history page loads the signed-in customer's orders and shows each status. */
const apiFetch = vi.fn();
const getSession = vi.fn();

vi.mock("../lib/supabase", () => ({ supabase: { auth: { getSession } } }));
vi.mock("../lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/api")>(),
  apiFetch,
}));

vi.mock("./cataloguePhoto", () => ({
  cataloguePhoto: (model: string) => `/catalogue/${model}.webp`,
}));

const { cancelOrder, fetchOrderHistory, orderErrorMessage, orderLineImage, trackerStep } = await import(
  "./orderApi"
);

describe("orderApi", () => {
  beforeEach(() => {
    apiFetch.mockReset();
    getSession.mockReset();
    getSession.mockResolvedValue({ data: { session: { user: { id: "customer-1" } } } });
  });

  it("cancels an order with a POST for the signed-in customer", async () => {
    apiFetch.mockResolvedValue({ status: "cancelled" });
    await cancelOrder("31", "customer-1");
    expect(apiFetch).toHaveBeenCalledWith("/me/orders/31/cancel", {
      method: "POST",
      expectedUserId: "customer-1",
    });
  });

  it("asks the API for the signed-in customer's orders", async () => {
    apiFetch.mockResolvedValue([]);
    await expect(fetchOrderHistory("customer-1")).resolves.toEqual([]);
    expect(apiFetch).toHaveBeenCalledWith("/me/orders", { expectedUserId: "customer-1" });
  });

  it("discards a response when the session changes after the request starts", async () => {
    let finishResponse!: () => void;
    apiFetch.mockReturnValueOnce(new Promise((resolve) => {
      finishResponse = () => resolve([{ orderNumber: "RLY-CUSTOMER-1" }]);
    }));

    const response = fetchOrderHistory("customer-1");
    expect(apiFetch).toHaveBeenCalledWith("/me/orders", { expectedUserId: "customer-1" });
    expect(getSession).not.toHaveBeenCalled();
    getSession.mockResolvedValue({ data: { session: { user: { id: "customer-2" } } } });
    finishResponse();

    await expect(response).rejects.toMatchObject({ status: 401, message: "Your session changed. Please try again." });
  });

  it.each([
    ["processing", "Processing"],
    ["in_transit", "In transit"],
    ["delivered", "Delivered"],
  ] as const)("shows %s as the %s step", (status, step) => {
    expect(trackerStep(status)).toBe(step);
  });

  it("has no tracker step for a cancelled order", () => {
    expect(trackerStep("cancelled")).toBeNull();
  });

  it("shows the API's message when the server refuses the request", async () => {
    const { ApiError } = await import("../lib/api");
    expect(orderErrorMessage(new ApiError(401, "Please sign in again."))).toBe(
      "Please sign in again.",
    );
  });

  it("shows a general message for anything else", () => {
    expect(orderErrorMessage(new Error("boom"))).toBe(
      "Something went wrong while loading your orders. Please try again.",
    );
  });

  it("uses the action's own sentence when one is given, and still prefers the API's message", async () => {
    const { ApiError } = await import("../lib/api");
    const fallback = "Could not cancel the order. Please try again.";
    expect(orderErrorMessage(new Error("boom"), fallback)).toBe(fallback);
    expect(orderErrorMessage(new ApiError(409, "An item has just shipped."), fallback)).toBe(
      "An item has just shipped.",
    );
  });

  describe("orderLineImage", () => {
    it("uses the uploaded product photo when there is one", () => {
      expect(orderLineImage({ imageUrl: "/uploads/p.webp", model: "NK-AM11-GRY" })).toBe(
        "/uploads/p.webp",
      );
    });

    it("falls back to the catalogue photo of the model for seeded products", () => {
      expect(orderLineImage({ imageUrl: null, model: "NK-AM11-GRY" })).toBe(
        "/catalogue/NK-AM11-GRY.webp",
      );
      expect(orderLineImage({ imageUrl: "   ", model: "NK-AM11-GRY" })).toBe(
        "/catalogue/NK-AM11-GRY.webp",
      );
    });

    it("shows the placeholder when there is neither a photo nor a model", () => {
      expect(orderLineImage({ imageUrl: null, model: null })).toBe("/images/photo-unavailable.svg");
    });
  });
});
