import { describe, expect, it, vi } from "vitest";

const apiFetch = vi.fn();
class ApiError extends Error {}
vi.mock("../lib/api", () => ({ apiFetch, ApiError }));

const { approveRefund, fetchStaffReturns, markReturnReceived, refundErrorMessage, rejectReturn } =
  await import("./refundApi");

/** SCRUM-46. The sales manager's calls, each checked against the signed-in user. */
describe("refundApi", () => {
  it("reads every request", async () => {
    apiFetch.mockResolvedValue([]);
    await fetchStaffReturns("sales-1");
    expect(apiFetch).toHaveBeenCalledWith("/staff/returns", {
      expectedUserId: "sales-1",
    });
  });

  it("posts each step to its own route, and the reason only when rejecting", async () => {
    apiFetch.mockResolvedValue({});
    await markReturnReceived("5", "sales-1");
    await approveRefund("5", "sales-1");
    await rejectReturn("5", "Worn", "sales-1");
    expect(apiFetch.mock.calls.slice(-3)).toEqual([
      ["/staff/returns/5/received", { method: "POST", expectedUserId: "sales-1" }],
      ["/staff/returns/5/approve", { method: "POST", expectedUserId: "sales-1" }],
      ["/staff/returns/5/reject", { method: "POST", expectedUserId: "sales-1", body: { reason: "Worn" } }],
    ]);
  });

  it("shows the server's message, or a fallback for anything else", () => {
    expect(refundErrorMessage(new ApiError("This refund was already approved."), "x")).toBe(
      "This refund was already approved.",
    );
    expect(refundErrorMessage(new Error("network"), "Try again")).toBe("Try again");
  });
});
