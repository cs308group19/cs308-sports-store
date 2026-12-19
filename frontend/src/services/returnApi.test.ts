import { describe, expect, it, vi } from "vitest";

const apiFetch = vi.fn();
vi.mock("../lib/api", () => ({ apiFetch }));

const { requestReturn } = await import("./returnApi");

/** SCRUM-45. A return request is a POST for the signed-in customer. */
describe("returnApi", () => {
  it("posts the chosen items and the reason", async () => {
    apiFetch.mockResolvedValue({ status: "requested" });
    const body = { items: [{ orderItemId: "40", quantity: 1 }], reason: "Too small" };
    await requestReturn("31", body, "customer-1");
    expect(apiFetch).toHaveBeenCalledWith("/me/orders/31/returns", {
      method: "POST",
      body,
      expectedUserId: "customer-1",
    });
  });
});
