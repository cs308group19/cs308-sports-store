import { ApiError, apiFetch, apiFetchFile, assertCurrentApiUser } from "../lib/api";
import type { InvoiceEmailStatus, InvoiceView, StaffInvoiceSummary } from "../types/invoice";

// The mailer may make several attempts before the endpoint returns the recorded status.
const EMAIL_RETRY_TIMEOUT_MS = 45_000;

/** Loads one of the signed-in customer's invoices. Another customer's invoice is a 404. */
export async function fetchInvoice(invoiceId: string, expectedUserId: string): Promise<InvoiceView> {
  const invoice = await apiFetch<InvoiceView>(`/me/invoices/${encodeURIComponent(invoiceId)}`, { expectedUserId });
  await assertCurrentApiUser(expectedUserId);
  return invoice;
}

/**
 * Downloads the invoice as a PDF. The file name comes from the server; `fallbackName` is used
 * when the browser is not allowed to read it.
 */
export async function fetchInvoicePdf(
  invoiceId: string,
  fallbackName: string,
  expectedUserId: string,
): Promise<{ blob: Blob; filename: string }> {
  const { blob, filename } = await apiFetchFile(`/me/invoices/${encodeURIComponent(invoiceId)}/pdf`, { expectedUserId });
  await assertCurrentApiUser(expectedUserId);
  return { blob, filename: filename ?? fallbackName };
}

/** Retries delivery on request and returns the status recorded by the server. */
export async function retryInvoiceEmail(
  invoiceId: string,
  expectedUserId: string,
): Promise<{ emailStatus: InvoiceEmailStatus }> {
  const result = await apiFetch<{ emailStatus: InvoiceEmailStatus }>(`/me/invoices/${encodeURIComponent(invoiceId)}/email`, {
    method: "POST",
    expectedUserId,
    timeoutMs: EMAIL_RETRY_TIMEOUT_MS,
  });
  await assertCurrentApiUser(expectedUserId);
  return result;
}

export async function fetchStaffInvoices(
  startDate: string,
  endDate: string,
  expectedUserId: string,
): Promise<StaffInvoiceSummary[]> {
  const query = new URLSearchParams({ startDate, endDate });
  const invoices = await apiFetch<StaffInvoiceSummary[]>(`/staff/invoices?${query}`, { expectedUserId });
  await assertCurrentApiUser(expectedUserId);
  return invoices;
}

export async function fetchStaffInvoicePdf(
  invoice: Pick<StaffInvoiceSummary, "id" | "invoiceNumber">,
  expectedUserId: string,
) {
  const { blob, filename } = await apiFetchFile(`/staff/invoices/${encodeURIComponent(invoice.id)}/pdf`, { expectedUserId });
  await assertCurrentApiUser(expectedUserId);
  return { blob, filename: filename ?? `${invoice.invoiceNumber}.pdf` };
}

/** True when the API answered 404: the invoice does not exist or belongs to someone else. */
export function isInvoiceNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

export function invoiceErrorMessage(
  error: unknown,
  fallback = "Something went wrong while loading your invoice. Please try again.",
): string {
  if (error instanceof ApiError) return error.message;
  return fallback;
}
