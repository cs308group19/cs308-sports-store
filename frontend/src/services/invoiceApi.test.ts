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
    await expect(fetchInvoice("7")).resolves.toMatchObject({ invoiceNumber: "INV-2026-000007" });
    expect(apiFetch).toHaveBeenCalledWith("/me/invoices/7");
  });

  it("keeps a path-like id inside the invoice URL", async () => {
    apiFetch.mockResolvedValue({});
    await fetchInvoice("7/pdf");
    expect(apiFetch).toHaveBeenCalledWith("/me/invoices/7%2Fpdf");
  });
});

describe("fetchInvoicePdf (SCRUM-26)", () => {
  const blob = new Blob(["%PDF-1.3"]);

  it("downloads the PDF of that invoice and keeps the server's file name", async () => {
    apiFetchFile.mockResolvedValue({ blob, filename: "INV-2026-000007.pdf" });
    await expect(fetchInvoicePdf("7", "fallback.pdf")).resolves.toEqual({
      blob,
      filename: "INV-2026-000007.pdf",
    });
    expect(apiFetchFile).toHaveBeenCalledWith("/me/invoices/7/pdf");
  });

  it("names the file after the invoice number when the server's name is not readable", async () => {
    apiFetchFile.mockResolvedValue({ blob, filename: null });
    const file = await fetchInvoicePdf("7", "INV-2026-000007.pdf");
    expect(file.filename).toBe("INV-2026-000007.pdf");
  });

  it("passes an error on, so the page can show a toast", async () => {
    apiFetchFile.mockRejectedValue(new ApiError(404, "Invoice not found."));
    await expect(fetchInvoicePdf("7", "x.pdf")).rejects.toMatchObject({ status: 404 });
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
