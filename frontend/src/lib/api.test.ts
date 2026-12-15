import { beforeEach, describe, expect, it, vi } from "vitest";

/** SCRUM-26. Downloading a file (the invoice PDF) with the signed-in user's token. */
const getSession = vi.fn();
vi.mock("./supabase", () => ({ supabase: { auth: { getSession } } }));

const { ApiError, apiFetch, apiFetchFile, assertCurrentApiUser, filenameFromDisposition } = await import("./api");

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  getSession.mockReset();
  getSession.mockResolvedValue({ data: { session: { access_token: "token-123" } } });
  vi.stubGlobal("fetch", fetchMock);
});

describe("filenameFromDisposition", () => {
  it("reads a quoted file name", () => {
    expect(filenameFromDisposition('attachment; filename="INV-2026-000007.pdf"')).toBe(
      "INV-2026-000007.pdf",
    );
  });

  it("reads an unquoted file name", () => {
    expect(filenameFromDisposition("attachment; filename=invoice.pdf; size=10")).toBe("invoice.pdf");
  });

  it("returns null when there is no header or no file name", () => {
    expect(filenameFromDisposition(null)).toBeNull();
    expect(filenameFromDisposition("attachment")).toBeNull();
  });
});

describe("apiFetchFile", () => {
  it("sends the access token and returns the file with the server's file name", async () => {
    const pdf = new Blob(["%PDF-1.3"], { type: "application/pdf" });
    fetchMock.mockResolvedValue(
      new Response(pdf, {
        status: 200,
        headers: { "Content-Disposition": 'attachment; filename="INV-2026-000007.pdf"' },
      }),
    );

    const file = await apiFetchFile("/me/invoices/7/pdf");

    expect(fetchMock).toHaveBeenCalledWith("/api/me/invoices/7/pdf", {
      headers: { Authorization: "Bearer token-123" },
      signal: expect.any(AbortSignal),
    });
    expect(file.filename).toBe("INV-2026-000007.pdf");
    expect(await file.blob.text()).toBe("%PDF-1.3");
  });

  it("returns a null file name when the header is not readable", async () => {
    fetchMock.mockResolvedValue(new Response("%PDF-1.3", { status: 200 }));
    await expect(apiFetchFile("/me/invoices/7/pdf")).resolves.toMatchObject({ filename: null });
  });

  it("sends no Authorization header without a session", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    fetchMock.mockResolvedValue(new Response("x", { status: 200 }));
    await apiFetchFile("/me/invoices/7/pdf");
    expect(fetchMock).toHaveBeenCalledWith("/api/me/invoices/7/pdf", {
      headers: {},
      signal: expect.any(AbortSignal),
    });
  });

  it("blocks an owner-bound file request if the session changed before fetching", async () => {
    getSession.mockResolvedValue({
      data: { session: { access_token: "other-token", user: { id: "other-manager" } } },
    });
    await expect(apiFetchFile("/staff/invoices/7/pdf", { expectedUserId: "original-manager" }))
      .rejects.toMatchObject({ status: 401 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("turns a 404 into an ApiError with the server's message", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ statusCode: 404, message: "Invoice not found." }, { status: 404 }),
    );
    const error = await apiFetchFile("/me/invoices/9/pdf").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, message: "Invoice not found." });
  });

  it("explains a network failure in plain words", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(apiFetchFile("/me/invoices/7/pdf")).rejects.toMatchObject({
      status: 0,
      message: expect.stringMatching(/cannot reach the server/i),
    });
  });
});

describe("assertCurrentApiUser", () => {
  it("rejects an absent or different session and accepts the same account", async () => {
    getSession.mockResolvedValueOnce({ data: { session: null } });
    getSession.mockResolvedValueOnce({
      data: { session: { access_token: "other-token", user: { id: "other-manager" } } },
    });
    getSession.mockResolvedValueOnce({
      data: { session: { access_token: "renewed-token", user: { id: "original-manager" } } },
    });
    await expect(assertCurrentApiUser("original-manager")).rejects.toMatchObject({ status: 401 });
    await expect(assertCurrentApiUser("original-manager")).rejects.toMatchObject({ status: 401 });
    await expect(assertCurrentApiUser("original-manager")).resolves.toBeUndefined();
  });
});


describe("owner-bound JSON requests", () => {
  it("stops a queued request when the current token belongs to another account", async () => {
    getSession.mockResolvedValue({
      data: { session: { access_token: "other-token", user: { id: "other-customer" } } },
    });

    await expect(apiFetch("/me/cart/items", {
      method: "POST",
      body: { productId: "3" },
      expectedUserId: "original-customer",
    })).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the matching authentication token", async () => {
    getSession.mockResolvedValue({
      data: { session: { access_token: "original-token", user: { id: "original-customer" } } },
    });
    fetchMock.mockResolvedValue(Response.json({ items: [], total: 0 }));

    await expect(apiFetch("/me/cart", { expectedUserId: "original-customer" })).resolves.toEqual({ items: [], total: 0 });
    expect(fetchMock).toHaveBeenCalledWith("/api/me/cart", expect.objectContaining({
      headers: { Authorization: "Bearer original-token" },
    }));
  });
});

describe("API base URL", () => {
  it("falls back to /api when VITE_API_URL is set but empty", async () => {
    // An empty value sent every call to the Vite dev server, which answered with index.html.
    vi.stubEnv("VITE_API_URL", "");
    vi.resetModules();
    try {
      const fresh = await import("./api");
      fetchMock.mockResolvedValue(Response.json([]));

      await fresh.apiFetch("/categories", { auth: false });
      expect(fetchMock.mock.calls[0][0]).toBe("/api/categories");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
