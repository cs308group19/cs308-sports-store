export interface InvoiceReference {
  id: string;
  customerId: string;
}

// Invoice IDs are positive PostgreSQL BIGINTs. Keep them as strings to preserve precision.
const MAX_INVOICE_ID = 9223372036854775807n;
const CUSTOMER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readReference(value: unknown): InvoiceReference | null {
  if (typeof value !== "object" || value === null || !("id" in value) || !("customerId" in value)) {
    return null;
  }
  const { id, customerId } = value;
  if (typeof id !== "string" || !/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > MAX_INVOICE_ID
    || typeof customerId !== "string" || !CUSTOMER_ID.test(customerId)) {
    return null;
  }
  // Copy only the navigation reference, never the fetched invoice or session credentials.
  return { id, customerId };
}

/** SCRUM-156. Read this tab's invoice entry. A route like /orders takes precedence over state. */
export function readInvoiceHistory(pathname: string, state: unknown): InvoiceReference | null {
  if (pathname !== "/" || typeof state !== "object" || state === null || !("invoice" in state)) {
    return null;
  }
  return readReference(state.invoice);
}

/** The current account is a prerequisite for fetching. The API still verifies invoice ownership. */
export function invoiceIdForCustomer(reference: InvoiceReference | null, customerId: string | null): string | null {
  return reference && reference.customerId === customerId ? reference.id : null;
}

export function invoiceHistoryEntry(reference: InvoiceReference | null, customerId: string | null) {
  const invoice = readReference(reference);
  return invoice && invoiceIdForCustomer(invoice, customerId) !== null ? { invoice } : null;
}
