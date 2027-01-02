import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type View } from "../../app/navigation";
import { Button } from "../../components/ui/Button";
import { Icon } from "../../components/ui/Icon";
import { Logo } from "../../components/ui/Logo";
import { Skeleton } from "../../components/ui/Skeleton";
import {
  fetchInvoice,
  fetchInvoicePdf,
  invoiceErrorMessage,
  isInvoiceNotFound,
  retryInvoiceEmail,
} from "../../services/invoiceApi";
import type { InvoiceView } from "../../types/invoice";
import { saveBlob } from "../../utils/download";
import {
  addressLines,
  firstName,
  formatAmount,
  formatDiscount,
  formatInvoiceDate,
} from "../../utils/invoiceFormat";
import type { Notify } from "../../components/ui/Toast";

type State =
  | { kind: "loading" }
  | { kind: "ready"; invoice: InvoiceView }
  | { kind: "not-found" }
  | { kind: "error"; message: string };

/**
 * PAID, and for a cancelled order (SCRUM-44) a red CANCELLED next to it with a muted line, which
 * says "refunded" only when the order was paid. The PDF shows the same; the invoice email's text
 * stays as it is.
 */
export function InvoiceStatus({ invoice }: { invoice: Pick<InvoiceView, "paid" | "status"> }) {
  const cancelled = invoice.status === "cancelled";
  if (!invoice.paid && !cancelled) return null;
  return (
    <>
      <span className="invoice-pills">
        {invoice.paid && <span className="status green invoice-paid">PAID</span>}
        {cancelled && <span className="status red invoice-cancelled">CANCELLED</span>}
      </span>
      {cancelled && (
        <span className="invoice-cancelled-note">
          {invoice.paid ? "This order was cancelled and refunded." : "This order was cancelled. No payment was taken."}
        </span>
      )}
    </>
  );
}

/**
 * The top of the page: "Order confirmed / Thanks, Jamie!" after a purchase, but "Order cancelled /
 * Your order was cancelled" (without the green check mark) for a cancelled order.
 */
export function InvoiceHeading({ invoice }: { invoice: Pick<InvoiceView, "status" | "billedTo"> }) {
  if (invoice.status === "cancelled") {
    return (
      <>
        <span className="eyebrow">Order cancelled</span>
        <h1>Your order was cancelled</h1>
      </>
    );
  }
  return (
    <>
      <div className="success-mark">
        <Icon name="check" size={34} />
      </div>
      <span className="eyebrow">Order confirmed</span>
      <h1>Thanks, {firstName(invoice.billedTo.name)}!</h1>
    </>
  );
}

/** "TOTAL PAID" only when the order was paid; otherwise just "TOTAL". */
export function invoiceTotalLabel(invoice: Pick<InvoiceView, "paid">): string {
  return invoice.paid ? "TOTAL PAID" : "TOTAL";
}

export function Invoice({
  customerId,
  invoiceId,
  notify,
  navigate,
}: {
  customerId: string | null;
  /** From the checkout response ({ orderId, orderNumber, invoiceId }). */
  invoiceId: string | null;
  notify: Notify;
  navigate: (v: View) => void;
}) {
  const [state, setState] = useState<State>(
    invoiceId === null ? { kind: "not-found" } : { kind: "loading" },
  );
  const [attempt, setAttempt] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [emailAction, setEmailAction] = useState<"retry" | "check" | null>(null);
  const [emailStatusUnknown, setEmailStatusUnknown] = useState(false);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (invoiceId === null || customerId === null) {
      setState({ kind: "not-found" });
      return;
    }
    let cancelled = false;
    setState({ kind: "loading" });
    fetchInvoice(invoiceId, customerId).then(
      (invoice) => {
        if (!cancelled && mounted.current) setState({ kind: "ready", invoice });
      },
      (error: unknown) => {
        if (cancelled || !mounted.current) return;
        setState(
          isInvoiceNotFound(error)
            ? { kind: "not-found" }
            : { kind: "error", message: invoiceErrorMessage(error) },
        );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [invoiceId, customerId, attempt]);

  if (state.kind === "loading")
    return (
      <div className="page invoice-page" aria-busy="true">
        <span className="sr-only" role="status">
          Loading your invoice
        </span>
        <Skeleton style={{ width: 64, height: 64, borderRadius: "50%", margin: "0 auto 20px" }} />
        <Skeleton style={{ width: "50%", height: 52, margin: "0 auto 16px" }} />
        <Skeleton style={{ width: "70%", margin: "0 auto" }} />
        <Skeleton className="invoice-skeleton" />
      </div>
    );

  if (state.kind === "not-found")
    return (
      <div className="page invoice-page">
        <span className="eyebrow">Invoice</span>
        <h1>We couldn’t find that invoice</h1>
        <p>It may not exist, or it may belong to another account. Your orders are listed below.</p>
        <div className="center-actions">
          <Button onClick={() => navigate("orders")}>View my orders</Button>
        </div>
      </div>
    );

  if (state.kind === "error")
    return (
      <div className="page invoice-page">
        <span className="eyebrow">Invoice</span>
        <h1>Your invoice could not be loaded</h1>
        <p role="alert">{state.message}</p>
        <div className="center-actions">
          <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
          <Button variant="outline" onClick={() => navigate("orders")}>
            View my orders
          </Button>
        </div>
      </div>
    );

  const { invoice } = state;
  const { seller, billedTo, deliverTo, payment } = invoice;
  const emailStatus = emailStatusUnknown ? undefined : invoice.emailStatus;
  const emailMessages = {
    pending: `The invoice email to ${billedTo.email} is pending.`,
    sent: `A copy of this invoice was sent to ${billedTo.email}.`,
    failed: `We couldn’t send the invoice to ${billedTo.email}.`,
  };
  const emailMessage = (emailStatus && emailMessages[emailStatus]) ?? "The invoice email status is unavailable.";

  const updateEmailStatus = async () => {
    if (!customerId || emailAction || emailStatus === "sent") return;
    const retry = emailStatus === "failed";
    setEmailAction(retry ? "retry" : "check");
    try {
      const result = retry
        ? await retryInvoiceEmail(invoice.id, customerId)
        : await fetchInvoice(invoice.id, customerId);
      if (!mounted.current) return;
      setState({ kind: "ready", invoice: { ...invoice, emailStatus: result.emailStatus } });
      setEmailStatusUnknown(false);
    } catch (error) {
      if (!mounted.current) return;
      if (retry) setEmailStatusUnknown(true);
      notify(invoiceErrorMessage(error, "Could not check the invoice email status. Please try again."), "warning");
    } finally {
      if (mounted.current) setEmailAction(null);
    }
  };

  const downloadPdf = async () => {
    if (!customerId) return;
    setDownloading(true);
    try {
      const { blob, filename } = await fetchInvoicePdf(invoice.id, `${invoice.invoiceNumber}.pdf`, customerId);
      if (mounted.current) saveBlob(blob, filename);
    } catch (error) {
      if (mounted.current) {
        notify(invoiceErrorMessage(error, "Could not prepare the invoice PDF. Please try again."), "warning");
      }
    } finally {
      if (mounted.current) setDownloading(false);
    }
  };
  const money = (value: number) => formatAmount(value, invoice.currency);

  return (
    <div className="page invoice-page">
      <InvoiceHeading invoice={invoice} />
      <p role="status">{emailAction === "retry" ? "Retrying the invoice email…" : emailMessage}</p>
      <article className="invoice">
        <div className="invoice-head">
          <div className="invoice-seller">
            <Logo size="large" tone="dark" />
            <b>{seller.name}</b>
            <span>{seller.address}</span>
            <span>
              {seller.taxOffice} · Tax no. {seller.taxNumber}
            </span>
          </div>
          <div className="invoice-id">
            <small>INVOICE</small>
            <b>{invoice.invoiceNumber}</b>
            <span>{formatInvoiceDate(invoice.issuedAt)}</span>
            <span>Order {invoice.orderNumber}</span>
            <InvoiceStatus invoice={invoice} />
          </div>
        </div>
        <div className="invoice-meta">
          <div>
            <small>BILLED TO</small>
            <b>{billedTo.name}</b>
            <span>{billedTo.email}</span>
            <span>{billedTo.address}</span>
          </div>
          <div>
            <small>DELIVER TO</small>
            <b>{deliverTo.recipient}</b>
            {addressLines(deliverTo.address, deliverTo.postalCode, deliverTo.city).map((line) => (
              <span key={line}>{line}</span>
            ))}
          </div>
        </div>
        <div className="table-wrap invoice-table">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Product</th>
                <th>Model</th>
                <th className="num">Qty</th>
                <th className="num">List price</th>
                <th className="num">Discount</th>
                <th className="num">Price paid</th>
                <th className="num">Line total</th>
              </tr>
            </thead>
            <tbody>
              {invoice.items.map((item, index) => (
                <tr key={index}>
                  <td>{index + 1}</td>
                  <td>{item.name}{item.size && <small> · Size {item.size}</small>}</td>
                  <td>{item.model ?? "—"}</td>
                  <td className="num">{item.quantity}</td>
                  <td className="num">{money(item.unitListPrice)}</td>
                  <td className="num">{formatDiscount(item.discountRate)}</td>
                  <td className="num">{money(item.unitPricePaid)}</td>
                  <td className="num">{money(item.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="invoice-totals">
          <div className="invoice-row">
            <span>Subtotal</span>
            <b>{money(invoice.subtotal)}</b>
          </div>
          <div className="invoice-row">
            <span>Discounts</span>
            <b>{invoice.discountTotal > 0 ? `−${money(invoice.discountTotal)}` : money(0)}</b>
          </div>
          <div className="invoice-row">
            <span>Delivery</span>
            <b>{invoice.deliveryFee > 0 ? money(invoice.deliveryFee) : "Free"}</b>
          </div>
          <div className="invoice-row">
            <span>Tax (8%)</span>
            <b>{money(invoice.tax)}</b>
          </div>
          <div className="invoice-row invoice-total">
            <span>{invoiceTotalLabel(invoice)}</span>
            <b>{money(invoice.total)}</b>
          </div>
        </div>
        <div className="invoice-foot">
          {payment && (
            <p>
              Paid by {payment.cardBrand ?? "card"} •••• {payment.cardLast4 ?? "----"}
              {payment.transactionRef && <> · Ref {payment.transactionRef}</>}
            </p>
          )}
          {invoice.status !== "cancelled" && <p>Returns accepted within 30 days of purchase.</p>}
        </div>
      </article>
      <div className="center-actions">
        {emailStatus !== "sent" && (
          <Button variant="outline" onClick={updateEmailStatus} disabled={emailAction !== null}>
            {emailStatus === "failed" ? "Retry email" : "Check email status"}
          </Button>
        )}
        <Button onClick={downloadPdf} disabled={downloading}>
          <Icon name="download" size={18} /> {downloading ? "Preparing PDF…" : "Download PDF"}
        </Button>
        <Button variant="outline" onClick={() => window.print()}>
          Print
        </Button>
        <Button variant="outline" onClick={() => navigate("orders")}>
          View my orders
        </Button>
      </div>
    </div>
  );
}
