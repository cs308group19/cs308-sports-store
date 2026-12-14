import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", () => ({ apiFetch: vi.fn() }));
const { apiFetch } = await import("../lib/api");
const { fetchCurrentUser, saveProfileDetails, toSessionUser } = await import("./profileApi");

const me = {
  id: "c1",
  email: "ayse@example.com",
  fullName: "Ayşe Yılmaz",
  taxId: "TR-12345",
  homeAddress: "Moda, Kadıköy",
  role: "customer" as const,
};

/** SCRUM-124. GET and PATCH /api/auth/me. */
describe("toSessionUser", () => {
  it("keeps the tax ID and the home address", () => {
    expect(toSessionUser(me)).toEqual({
      id: "c1",
      name: "Ayşe Yılmaz",
      email: "ayse@example.com",
      taxId: "TR-12345",
      homeAddress: "Moda, Kadıköy",
      role: "Customer",
    });
  });

  it("reads a new account without a tax ID or address as empty", () => {
    expect(toSessionUser({ ...me, taxId: null, homeAddress: null })).toMatchObject({
      taxId: null,
      homeAddress: null,
    });
  });
});

describe("fetchCurrentUser", () => {
  it("loads the profile from GET /auth/me", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({ ...me, taxId: null });

    await expect(fetchCurrentUser()).resolves.toMatchObject({ id: "c1", taxId: null });
    expect(apiFetch).toHaveBeenCalledWith("/auth/me");
  });
});

describe("saveProfileDetails", () => {
  it("sends only the changed fields to PATCH /auth/me for the signed-in account", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({ ...me, homeAddress: "Kadıköy, Istanbul" });

    const saved = await saveProfileDetails({ homeAddress: "Kadıköy, Istanbul" }, "c1");

    expect(apiFetch).toHaveBeenCalledWith("/auth/me", {
      method: "PATCH",
      body: { homeAddress: "Kadıköy, Istanbul" },
      expectedUserId: "c1",
    });
    expect(saved).toMatchObject({ taxId: "TR-12345", homeAddress: "Kadıköy, Istanbul" });
  });

  it("passes a refused save on to the form", async () => {
    vi.mocked(apiFetch).mockRejectedValueOnce(new Error("taxId must be longer"));

    await expect(saveProfileDetails({ taxId: "TR-1" }, "c1")).rejects.toThrow("taxId must be longer");
  });
});
