import { beforeEach, describe, expect, it, vi } from "vitest";

/** SCRUM-25. The invoice page loads the invoice of the signed-in customer from the API. */
const apiFetch = vi.fn();
const apiFetchFile = vi.fn();
const assertCurrentApiUser = vi.fn();

vi.mock("../lib/api", () => ({
  apiFetch,
  apiFetchFile,
  assertCurrentApiUser,
  ApiError: class ApiError extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));

const {
  fetchInvoice,
  fetchInvoicePdf,
  fetchStaffInvoices,
  fetchStaffInvoicePdf,
  invoiceErrorMessage,
  isInvoiceNotFound,
  retryInvoiceEmail,
} = await import("./invoiceApi");
const { ApiError } = await import("../lib/api");

beforeEach(() => {
  apiFetch.mockReset();
  apiFetchFile.mockReset();
  assertCurrentApiUser.mockReset();
});

describe("fetchInvoice", () => {
  it("asks for the invoice by the id from the checkout response", async () => {
    apiFetch.mockResolvedValue({ id: "7", invoiceNumber: "INV-2026-000007" });
    await expect(fetchInvoice("7", "customer")).resolves.toMatchObject({ invoiceNumber: "INV-2026-000007" });
    expect(apiFetch).toHaveBeenCalledWith("/me/invoices/7", { expectedUserId: "customer" });
  });

  it("keeps a path-like id inside the invoice URL", async () => {
    apiFetch.mockResolvedValue({});
    await fetchInvoice("7/pdf", "customer");
    expect(apiFetch).toHaveBeenCalledWith("/me/invoices/7%2Fpdf", { expectedUserId: "customer" });
  });
});

describe("fetchInvoicePdf (SCRUM-26)", () => {
  const blob = new Blob(["%PDF-1.3"]);

  it("downloads the PDF of that invoice and keeps the server's file name", async () => {
    apiFetchFile.mockResolvedValue({ blob, filename: "INV-2026-000007.pdf" });
    await expect(fetchInvoicePdf("7", "fallback.pdf", "customer")).resolves.toEqual({
      blob,
      filename: "INV-2026-000007.pdf",
    });
    expect(apiFetchFile).toHaveBeenCalledWith("/me/invoices/7/pdf", { expectedUserId: "customer" });
  });

  it("names the file after the invoice number when the server's name is not readable", async () => {
    apiFetchFile.mockResolvedValue({ blob, filename: null });
    const file = await fetchInvoicePdf("7", "INV-2026-000007.pdf", "customer");
    expect(file.filename).toBe("INV-2026-000007.pdf");
  });

  it("passes an error on, so the page can show a toast", async () => {
    apiFetchFile.mockRejectedValue(new ApiError(404, "Invoice not found."));
    await expect(fetchInvoicePdf("7", "x.pdf", "customer")).rejects.toMatchObject({ status: 404 });
  });
});

describe("customer invoice email retry", () => {
  it.each(["failed", "sent", "pending"])("returns the recorded %s status from the owner route", async (emailStatus) => {
    apiFetch.mockResolvedValue({ emailStatus });
    await expect(retryInvoiceEmail("7/email", "customer")).resolves.toEqual({ emailStatus });
    expect(apiFetch).toHaveBeenCalledExactlyOnceWith(
      "/me/invoices/7%2Femail/email",
      expect.objectContaining({ method: "POST", expectedUserId: "customer" }),
    );
  });

  it("surfaces the throttle response without sending another request", async () => {
    apiFetch.mockRejectedValue(new ApiError(429, "Too many requests."));
    await expect(retryInvoiceEmail("7", "customer")).rejects.toMatchObject({ status: 429 });
    expect(apiFetch).toHaveBeenCalledOnce();
  });
});

describe("customer invoice account changes", () => {
  it.each([
    ["switches accounts", "new-customer"],
    ["logs out", null],
  ])("withholds invoice data, PDF, and email results if the customer %s", async (_, newUser) => {
    let currentUser: string | null = "customer";
    let finishRequests!: () => void;
    const waitForResponse = new Promise<void>((resolve) => {
      finishRequests = resolve;
    });
    apiFetch.mockImplementation(async (url: string) => {
      await waitForResponse;
      return url.endsWith("/email") ? { emailStatus: "sent" } : { id: "7" };
    });
    apiFetchFile.mockImplementation(async () => {
      await waitForResponse;
      return { blob: new Blob(["%PDF-1.3"]), filename: "private.pdf" };
    });
    assertCurrentApiUser.mockImplementation(async (expectedUserId: string) => {
      if (currentUser !== expectedUserId) throw new ApiError(401, "Your session changed.");
    });

    const invoice = fetchInvoice("7", "customer");
    const pdf = fetchInvoicePdf("7", "fallback.pdf", "customer");
    const email = retryInvoiceEmail("7", "customer");
    currentUser = newUser;
    finishRequests();

    await Promise.all([
      expect(invoice).rejects.toMatchObject({ status: 401 }),
      expect(pdf).rejects.toMatchObject({ status: 401 }),
      expect(email).rejects.toMatchObject({ status: 401 }),
    ]);
  });
});

describe("manager invoices (SCRUM-41)", () => {
  it("requests both dates as calendar days from the staff invoice route", async () => {
    const invoices = [{ id: "7", invoiceNumber: "INV-2026-000007" }];
    apiFetch.mockResolvedValue(invoices);
    await expect(fetchStaffInvoices("2026-11-24", "2026-11-25", "manager")).resolves.toEqual(invoices);
    expect(apiFetch).toHaveBeenCalledWith(
      "/staff/invoices?startDate=2026-11-24&endDate=2026-11-25",
      { expectedUserId: "manager" },
    );
    expect(assertCurrentApiUser).toHaveBeenCalledWith("manager");
  });

  it("uses the staff PDF route and falls back to the selected invoice number", async () => {
    const blob = new Blob(["%PDF-1.3"]);
    apiFetchFile.mockResolvedValue({ blob, filename: null });
    await expect(
      fetchStaffInvoicePdf({ id: "7/pdf", invoiceNumber: "INV-2026-000007" }, "manager"),
    ).resolves.toEqual({ blob, filename: "INV-2026-000007.pdf" });
    expect(apiFetchFile).toHaveBeenCalledWith("/staff/invoices/7%2Fpdf/pdf", { expectedUserId: "manager" });
    expect(assertCurrentApiUser).toHaveBeenCalledWith("manager");
  });

  it("uses the exact staff invoice ID and discards a delayed PDF after switching managers", async () => {
    const invoice = { id: "9223372036854775807", invoiceNumber: "INV-42" };
    let manager = "first-manager";
    let finish!: (file: { blob: Blob; filename: string }) => void;
    apiFetchFile.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    assertCurrentApiUser.mockImplementation(async (userId: string) => {
      if (manager !== userId) throw new ApiError(401, "Your session changed.");
    });

    const pending = fetchStaffInvoicePdf(invoice, manager);
    expect(apiFetchFile).toHaveBeenCalledExactlyOnceWith("/staff/invoices/9223372036854775807/pdf", {
      expectedUserId: "first-manager",
    });
    manager = "next-manager";
    finish({ blob: new Blob(["%PDF-1.3"]), filename: "INV-42.pdf" });

    await expect(pending).rejects.toMatchObject({ status: 401 });
  });

  it("withholds a completed list or PDF when the original session is gone", async () => {
    apiFetch.mockResolvedValue([{ id: "7" }]);
    apiFetchFile.mockResolvedValue({ blob: new Blob(["%PDF-1.3"]), filename: null });
    assertCurrentApiUser.mockRejectedValue(new ApiError(401, "Your session changed."));

    await expect(fetchStaffInvoices("2026-11-24", "2026-11-25", "manager")).rejects.toMatchObject({ status: 401 });
    await expect(
      fetchStaffInvoicePdf({ id: "7", invoiceNumber: "INV-2026-000007" }, "manager"),
    ).rejects.toMatchObject({ status: 401 });
  });
});

describe("invoice errors", () => {
  it("treats a 404 as not found, whoever owns the invoice", () => {
    expect(isInvoiceNotFound(new ApiError(404, "Invoice not found."))).toBe(true);
  });

  it("does not treat other failures as not found", () => {
    expect(isInvoiceNotFound(new ApiError(500, "Boom"))).toBe(false);
    expect(isInvoiceNotFound(new ApiError(401, "Unauthorized"))).toBe(false);
    expect(isInvoiceNotFound(new Error("network"))).toBe(false);
  });

  it("shows the API message, or a plain one for an unknown failure", () => {
    expect(invoiceErrorMessage(new ApiError(0, "Cannot reach the server."))).toBe(
      "Cannot reach the server.",
    );
    expect(invoiceErrorMessage(new Error("x"))).toMatch(/try again/i);
  });
});
