import { describe, expect, it, vi } from "vitest";

const apiFetch = vi.fn();
const assertCurrentApiUser = vi.fn();
vi.mock("../lib/api", () => ({ apiFetch, assertCurrentApiUser }));

const { listMyReturns, requestReturn } = await import("./returnApi");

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

  it("lists the signed-in customer's returns and checks the account did not change meanwhile", async () => {
    apiFetch.mockResolvedValue([{ id: "1" }]);
    assertCurrentApiUser.mockResolvedValue(undefined);
    await expect(listMyReturns("customer-1")).resolves.toEqual([{ id: "1" }]);
    expect(apiFetch).toHaveBeenCalledWith("/me/returns", { expectedUserId: "customer-1" });
    expect(assertCurrentApiUser).toHaveBeenCalledWith("customer-1");
  });

  it("does not hand over another account's returns", async () => {
    apiFetch.mockResolvedValue([{ id: "1" }]);
    assertCurrentApiUser.mockRejectedValue(new Error("The account changed."));
    await expect(listMyReturns("customer-1")).rejects.toThrow("The account changed.");
  });
});
