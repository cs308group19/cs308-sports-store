import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { DashboardShell } from "../../components/layout/DashboardShell";
import { Button } from "../../components/ui/Button";
import { Skeleton } from "../../components/ui/Skeleton";
import { fetchStaffInvoicePdf, fetchStaffInvoices, invoiceErrorMessage } from "../../services/invoiceApi";
import type { StaffInvoiceSummary } from "../../types/invoice";
import { saveBlob } from "../../utils/download";
import { formatAmount, formatInvoiceDate } from "../../utils/invoiceFormat";

type Result =
  | { kind: "idle" | "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; invoices: StaffInvoiceSummary[] };

/** The native PDF viewer exposes printing for the actual invoice, including all its pages. */
function showPdf(preview: Window, blob: Blob) {
  if (preview.closed) return;
  const url = URL.createObjectURL(blob);
  preview.location.replace(url);
  // Keep the PDF available for the viewer while its tab is open.
  const check = window.setInterval(() => {
    if (!preview.closed) return;
    URL.revokeObjectURL(url);
    window.clearInterval(check);
  }, 5000);
}

export function Invoices({
  notify,
  userId,
  manager = "sales",
}: {
  notify: (s: string) => void;
  userId: string;
  manager?: "sales" | "product";
}) {
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [result, setResult] = useState<Result>({ kind: "idle" });
  const [preparing, setPreparing] = useState<string | null>(null);
  const mounted = useRef(false);
  const pendingPreview = useRef<Window | null>(null);
  const loading = result.kind === "loading";

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pendingPreview.current?.close();
      pendingPreview.current = null;
    };
  }, []);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (endDate < startDate) {
      setResult({ kind: "error", message: "End date must be on or after the start date." });
      return;
    }
    setResult({ kind: "loading" });
    try {
      const invoices = await fetchStaffInvoices(startDate, endDate, userId);
      if (mounted.current) setResult({ kind: "ready", invoices });
    } catch (error) {
      if (!mounted.current) return;
      setResult({
        kind: "error",
        message: invoiceErrorMessage(error, "Could not load invoices. Please try again."),
      });
    }
  }

  async function getPdf(invoice: StaffInvoiceSummary, action: "print" | "save") {
    // Open the tab from the click so the browser accepts it before the authenticated fetch.
    const preview = action === "print" ? window.open("about:blank", "_blank") : null;
    if (action === "print" && !preview) {
      notify("Allow pop-ups to open the invoice for printing, or save its PDF.");
      return;
    }

    pendingPreview.current = preview;
    setPreparing(invoice.id);
    try {
      if (preview) {
        preview.opener = null;
        preview.document.title = invoice.invoiceNumber;
        preview.document.body.textContent = "Preparing invoice PDF…";
      }
      const { blob, filename } = await fetchStaffInvoicePdf(invoice, userId);
      if (!mounted.current) return;
      if (preview) showPdf(preview, blob);
      else saveBlob(blob, filename);
    } catch (error) {
      preview?.close();
      if (mounted.current) {
        notify(invoiceErrorMessage(error, "Could not prepare the invoice PDF. Please try again."));
      }
    } finally {
      pendingPreview.current = null;
      if (mounted.current) setPreparing(null);
    }
  }

  return (
    <DashboardShell
      eyebrow={manager === "product" ? "Fulfillment records" : "Financial records"}
      title={manager === "product" ? "Product invoices" : "Invoices"}
    >
      <form className="inline-form" aria-label="Filter invoices by issue date" onSubmit={search}>
        <label>
          Start date
          <input
            type="date"
            required
            min="0001-01-01"
            max="9999-12-31"
            disabled={loading}
            value={startDate}
            onChange={(event) => {
              setStartDate(event.target.value);
              setResult({ kind: "idle" });
            }}
          />
        </label>
        <label>
          End date
          <input
            type="date"
            required
            min="0001-01-01"
            max="9999-12-31"
            disabled={loading}
            value={endDate}
            onChange={(event) => {
              setEndDate(event.target.value);
              setResult({ kind: "idle" });
            }}
          />
        </label>
        <Button type="submit" disabled={loading}>
          {loading ? "Loading invoices…" : "Find invoices"}
        </Button>
      </form>
      <div className="table-wrap" aria-busy={loading}>
        {result.kind === "idle" && (
          <p className="empty">Select an issue date range. Both dates are included in Istanbul time.</p>
        )}
        {result.kind === "loading" && (
          <div className="table-skeleton" role="status">
            <span className="sr-only">Loading invoices</span>
            {[0, 1, 2].map((row) => <Skeleton key={row} style={{ height: 40 }} />)}
          </div>
        )}
        {result.kind === "error" && <p className="empty" role="alert">{result.message}</p>}
        {result.kind === "ready" && (
          result.invoices.length === 0 ? (
            <p className="empty" role="status">No invoices were issued in this date range.</p>
          ) : (
            <table>
              <caption className="sr-only">Invoices issued in the selected date range</caption>
              <thead>
                <tr>
                  <th scope="col">Invoice</th>
                  <th scope="col">Issue date</th>
                  <th scope="col">Order</th>
                  <th scope="col">Customer</th>
                  <th scope="col">Total</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {result.invoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td><b>{invoice.invoiceNumber}</b></td>
                    <td><time dateTime={invoice.issuedAt}>{formatInvoiceDate(invoice.issuedAt)}</time></td>
                    <td>{invoice.orderNumber}</td>
                    <td className="customer-name">{invoice.customerName}</td>
                    <td>{formatAmount(invoice.total, invoice.currency)}</td>
                    <td>
                      <div className="button-group">
                        <Button
                          variant="outline"
                          disabled={preparing !== null}
                          aria-label={`Open ${invoice.invoiceNumber} to view or print in a new tab`}
                          onClick={() => void getPdf(invoice, "print")}
                        >
                          View / Print
                        </Button>
                        <Button
                          variant="outline"
                          disabled={preparing !== null}
                          aria-label={`Save ${invoice.invoiceNumber} as PDF`}
                          onClick={() => void getPdf(invoice, "save")}
                        >
                          Save PDF
                        </Button>
                      </div>
                      {preparing === invoice.id && <small role="status">Preparing PDF…</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}
      </div>
    </DashboardShell>
  );
}
