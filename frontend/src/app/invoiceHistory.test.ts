import { describe, expect, it } from "vitest";
import { invoiceHistoryEntry, invoiceIdForCustomer, readInvoiceHistory } from "./invoiceHistory";

const customerId = "8b269ca5-d963-474d-8ba8-af7852ad45cd";
const otherCustomerId = "0dd590c5-6aef-4452-ba0a-909ab5cd5e5a";
const reference = { id: "9223372036854775807", customerId };

describe("customer invoice history", () => {
  it("keeps only the precise invoice ID and customer ID in the history entry", () => {
    const source = { ...reference, billedTo: { email: "unused@example.invalid" }, accessToken: "unused" };
    const entry = invoiceHistoryEntry(source, customerId);
    expect(entry).toEqual({ invoice: reference });
    expect(readInvoiceHistory("/", structuredClone(entry))).toEqual(reference);
  });

  it("only saves an entry for the current customer", () => {
    expect(invoiceHistoryEntry(reference, otherCustomerId)).toBeNull();
    expect(invoiceHistoryEntry(reference, null)).toBeNull();
  });

  it("only uses a restored invoice after the owning customer is known", () => {
    const restored = readInvoiceHistory("/", { invoice: reference });
    expect(invoiceIdForCustomer(restored, null)).toBeNull();
    expect(invoiceIdForCustomer(restored, customerId)).toBe(reference.id);
    expect(invoiceIdForCustomer(restored, otherCustomerId)).toBeNull();
  });

  it.each(["/auth", "/orders", "/returns", "/support/requests", "/notifications"])(
    "does not override the %s route",
    (pathname) => expect(readInvoiceHistory(pathname, { invoice: reference })).toBeNull(),
  );

  it.each([null, undefined, {}, { shop: {} }, { productId: "14" }, { invoice: null }])(
    "ignores unrelated or incomplete state %j",
    (state) => expect(readInvoiceHistory("/", state)).toBeNull(),
  );

  it.each([17, "", "0", "017", "-1", " 17", "1e1", "17/19", "9223372036854775808"])(
    "rejects an invalid invoice ID %j",
    (id) => expect(readInvoiceHistory("/", { invoice: { id, customerId } })).toBeNull(),
  );

  it("rejects an invoice with an invalid account reference", () => {
    expect(readInvoiceHistory("/", { invoice: { id: "17", customerId: "not-an-account-id" } })).toBeNull();
    expect(readInvoiceHistory("/", { invoice: { id: "17" } })).toBeNull();
  });
});
