import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DashboardShell } from "../../components/layout/DashboardShell";
import { Button } from "../../components/ui/Button";
import { Skeleton } from "../../components/ui/Skeleton";
import { assertCurrentApiUser } from "../../lib/api";
import {
  type Delivery,
  deliveryErrorMessage,
  fetchDeliveries,
  updateDeliveryStatus,
} from "../../services/deliveryApi";
import { fetchStaffInvoicePdf, invoiceErrorMessage } from "../../services/invoiceApi";
import {
  type DeliveryAction,
  type DeliveryFilter,
  countByFilter,
  filterDeliveries,
  FILTERS,
  formatDate,
  nextAction,
  replaceDelivery,
  shortCustomerId,
  sortDeliveries,
  statusClass,
  statusLabel,
} from "../../utils/deliveries";
import { saveBlob, showPdf } from "../../utils/download";
import { money } from "../../utils/format";
import type { Notify } from "../../components/ui/Toast";

type LoadState = { status: "loading" } | { status: "ready" } | { status: "error"; message: string };
type PdfAction = "view" | "download";

/**
 * SCRUM-127. The customer's name in bold, the email under it and the short ID in small text, with
 * the full ID in the tooltip. Without a name (no profile) only the short ID is shown.
 */
export function CustomerCell({
  delivery,
}: {
  delivery: Pick<Delivery, "customerId" | "customerName" | "customerEmail">;
}) {
  const shortId = shortCustomerId(delivery.customerId);
  if (!delivery.customerName) return <td title={delivery.customerId}>{shortId}</td>;
  return (
    <td title={delivery.customerId}>
      <span className="delivery-customer">
        <b>{delivery.customerName}</b>
        {delivery.customerEmail && <span>{delivery.customerEmail}</span>}
        <small>{shortId}</small>
      </span>
    </td>
  );
}

export function ProductCell({ delivery }: { delivery: Pick<Delivery, "productName" | "productId" | "size"> }) {
  return (
    <td className="delivery-product">
      <span>{delivery.productName}</span>
      {delivery.size && <b className="delivery-size">Size {delivery.size}</b>}
      <small>ID {delivery.productId}</small>
    </td>
  );
}

export function ShippingCell({
  delivery,
}: {
  delivery: Pick<Delivery, "deliveryRecipient" | "deliveryAddress">;
}) {
  const recipient = delivery.deliveryRecipient?.trim();
  return (
    <td className="delivery-shipping">
      {recipient && <span>Ship to <b>{recipient}</b></span>}
      {delivery.deliveryAddress}
    </td>
  );
}

export function OrderCell({
  delivery,
  busy,
  preparing,
  error,
  onPdf,
}: {
  delivery: Pick<Delivery, "orderNumber" | "invoice">;
  busy: boolean;
  preparing: boolean;
  error?: string;
  onPdf: (action: PdfAction) => void;
}) {
  const { orderNumber, invoice } = delivery;
  return (
    <td className="delivery-order">
      <b>{orderNumber}</b>
      {invoice ? (
        <>
          <small>{invoice.invoiceNumber}</small>
          <div className="button-group delivery-invoice-actions">
            <Button
              variant="outline"
              disabled={busy}
              aria-label={`View PDF for ${invoice.invoiceNumber} in a new tab`}
              onClick={() => onPdf("view")}
            >
              View PDF
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              aria-label={`Download PDF for ${invoice.invoiceNumber}`}
              onClick={() => onPdf("download")}
            >
              Download PDF
            </Button>
          </div>
          {preparing && <small role="status">Preparing PDF…</small>}
          {error && <small role="alert">{error}</small>}
        </>
      ) : <small>Invoice unavailable</small>}
    </td>
  );
}

export function DeliveryRefreshButton({
  refreshing,
  saving,
  onRefresh,
}: {
  refreshing: boolean;
  saving: boolean;
  onRefresh: () => void;
}) {
  return (
    <>
      <Button type="button" variant="outline" disabled={refreshing || saving} onClick={onRefresh}>
        {refreshing ? "Refreshing…" : "Refresh"}
      </Button>
      {refreshing && <span className="sr-only" role="status">Refreshing deliveries</span>}
    </>
  );
}

/**
 * SCRUM-34. The product manager's delivery list, from GET /api/staff/deliveries. A delivery only
 * moves forward (processing, in transit, delivered); the server enforces it and keeps the order's
 * status in line with its deliveries.
 */
export function Deliveries({ notify, userId }: { notify: Notify; userId: string }) {
  const [rows, setRows] = useState<Delivery[]>([]);
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [filter, setFilter] = useState<DeliveryFilter>("all");
  /** The delivery that is waiting for "Yes, delivered", and the one being saved. */
  const [confirming, setConfirming] = useState<Delivery["id"] | null>(null);
  const [saving, setSaving] = useState<Delivery["id"] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [preparingPdf, setPreparingPdf] = useState<Delivery["id"] | null>(null);
  const [pdfError, setPdfError] = useState<{ deliveryId: Delivery["id"]; message: string } | null>(null);
  const pendingPdf = useRef<{ preview: Window | null } | null>(null);
  const mounted = useRef(false);
  const pendingChange = useRef<symbol | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pendingChange.current = null;
      pendingPdf.current?.preview?.close();
      pendingPdf.current = null;
    };
  }, []);

  // The stored session can change before the auth provider commits the new account.
  const hasCurrentSession = useCallback(async () => {
    if (!mounted.current) return false;
    try {
      await assertCurrentApiUser(userId);
    } catch {
      return false;
    }
    return mounted.current;
  }, [userId]);

  const loadRows = useCallback(async (request: symbol, keepRows: boolean) => {
    try {
      const deliveries = await fetchDeliveries(userId);
      if (!(await hasCurrentSession()) || pendingChange.current !== request) return;
      setRows(sortDeliveries(deliveries));
      setConfirming(null);
      setRefreshError(null);
      setState({ status: "ready" });
    } catch (error) {
      if (!(await hasCurrentSession()) || pendingChange.current !== request) return;
      const message = deliveryErrorMessage(error);
      if (keepRows) setRefreshError(message);
      else setState({ status: "error", message });
    }
  }, [hasCurrentSession, userId]);

  const load = useCallback(async (refresh = false) => {
    if (!mounted.current || pendingChange.current) return;
    const request = Symbol();
    pendingChange.current = request;
    if (refresh) {
      setRefreshing(true);
      setRefreshError(null);
    } else {
      setState({ status: "loading" });
    }
    try {
      await loadRows(request, refresh);
    } finally {
      if (pendingChange.current === request) {
        pendingChange.current = null;
        setRefreshing(false);
      }
    }
  }, [loadRows]);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = countByFilter(rows);
  const visible = filterDeliveries(rows, filter);

  async function openInvoice(delivery: Delivery, action: PdfAction) {
    if (!mounted.current || !delivery.invoice || pendingPdf.current) return;
    const preview = action === "view" ? window.open("about:blank", "_blank") : null;
    if (action === "view" && !preview) {
      setPdfError({ deliveryId: delivery.id, message: "Allow pop-ups to view the invoice, or download its PDF." });
      return;
    }

    const request = { preview };
    pendingPdf.current = request;
    setPreparingPdf(delivery.id);
    setPdfError(null);
    let displayed = false;
    try {
      if (preview) {
        preview.opener = null;
        preview.document.title = "Invoice PDF";
        preview.document.body.textContent = "Preparing PDF…";
      }
      const { blob, filename } = await fetchStaffInvoicePdf(delivery.invoice, userId);
      if (!(await hasCurrentSession()) || pendingPdf.current !== request) return;
      if (preview) {
        showPdf(preview, blob);
        displayed = true;
      } else {
        saveBlob(blob, filename);
      }
    } catch (error) {
      if ((await hasCurrentSession()) && pendingPdf.current === request) {
        setPdfError({
          deliveryId: delivery.id,
          message: invoiceErrorMessage(error, "Could not prepare the invoice PDF. Please try again."),
        });
      }
    } finally {
      if (!displayed) preview?.close();
      if (pendingPdf.current === request) {
        pendingPdf.current = null;
        setPreparingPdf(null);
      }
    }
  }

  async function move(delivery: Delivery, action: DeliveryAction) {
    if (!mounted.current || pendingChange.current) return;
    const request = Symbol();
    pendingChange.current = request;
    setConfirming(null);
    setSaving(delivery.id);
    try {
      const { delivery: updated } = await updateDeliveryStatus(delivery.id, action.next, userId);
      if (!(await hasCurrentSession()) || pendingChange.current !== request) return;
      setRows((current) => replaceDelivery(current, updated));
      notify(`${updated.deliveryNumber} is now ${statusLabel(updated.status).toLowerCase()}`);
    } catch (error) {
      if (!(await hasCurrentSession()) || pendingChange.current !== request) return;
      notify(deliveryErrorMessage(error), "warning");
      // Someone else may have changed it, so show what is saved now.
      await loadRows(request, true);
    } finally {
      if (pendingChange.current === request) {
        pendingChange.current = null;
        setSaving(null);
      }
    }
  }

  const statusActionsBusy = refreshing || saving !== null;

  function renderAction(delivery: Delivery) {
    const action = nextAction(delivery.status);
    if (!action) return <span className="muted">-</span>;
    if (confirming === delivery.id) {
      return (
        <span className="button-group">
          <Button disabled={statusActionsBusy} onClick={() => void move(delivery, action)}>Yes, delivered</Button>
          <Button variant="outline" onClick={() => setConfirming(null)}>
            Cancel
          </Button>
        </span>
      );
    }
    return (
      <Button
        variant={action.needsConfirmation ? "dark" : "primary"}
        disabled={statusActionsBusy}
        onClick={() => {
          if (pendingChange.current) return;
          if (action.needsConfirmation) setConfirming(delivery.id);
          else void move(delivery, action);
        }}
      >
        {saving === delivery.id ? "Saving..." : action.label}
      </Button>
    );
  }

  const refreshButton = (
    <DeliveryRefreshButton refreshing={refreshing} saving={saving !== null} onRefresh={() => void load(true)} />
  );

  return (
    <DashboardShell
      eyebrow="Fulfillment"
      title="Deliveries"
      actions={state.status === "ready" && rows.length > 0 ? refreshButton : null}
    >
      {state.status === "error" ? (
        <div className="empty">
          <h2>Deliveries could not be loaded</h2>
          <p>{state.message}</p>
          <Button onClick={() => void load()}>Try again</Button>
        </div>
      ) : (
        <>
          {refreshError && <p role="alert">Could not refresh deliveries. {refreshError}</p>}
          <div className="auth-tabs" role="tablist" aria-label="Filter deliveries by status">
            {FILTERS.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                className={filter === key ? "active" : ""}
                onClick={() => setFilter(key)}
              >
                {label} ({counts[key]})
              </button>
            ))}
          </div>
          <div className="table-wrap" aria-busy={state.status === "loading" || refreshing}>
            {state.status === "loading" ? (
              <div className="table-skeleton">
                <span className="sr-only" role="status">
                  Loading deliveries
                </span>
                {[0, 1, 2, 3].map((row) => (
                  <Skeleton key={row} style={{ height: 40 }} />
                ))}
              </div>
            ) : visible.length === 0 ? (
              <div className="empty">
                <h2>{rows.length === 0 ? "No deliveries yet" : "No deliveries in this view"}</h2>
                {rows.length === 0 ? (
                  <>
                    <p>Deliveries appear here after customers place orders.</p>
                    {refreshButton}
                  </>
                ) : (
                  <Button variant="outline" onClick={() => setFilter("all")}>
                    Show all deliveries
                  </Button>
                )}
              </div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Delivery #</th>
                    <th>Order / invoice</th>
                    <th>Customer</th>
                    <th>Product</th>
                    <th>Qty</th>
                    <th>Total</th>
                    <th>Shipping</th>
                    <th>Status</th>
                    <th>Completed</th>
                    <th>Update</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <b>{d.deliveryNumber}</b>
                      </td>
                      <OrderCell
                        delivery={d}
                        busy={preparingPdf !== null}
                        preparing={preparingPdf === d.id}
                        error={pdfError?.deliveryId === d.id ? pdfError.message : undefined}
                        onPdf={(action) => void openInvoice(d, action)}
                      />
                      <CustomerCell delivery={d} />
                      <ProductCell delivery={d} />
                      <td>{d.quantity}</td>
                      <td>{money(d.totalPrice)}</td>
                      <ShippingCell delivery={d} />
                      <td>
                        <span className={`status ${statusClass(d.status)}`}>{statusLabel(d.status)}</span>
                      </td>
                      <td>
                        <span className={`status ${d.isCompleted ? "green" : "orange-status"}`}>
                          {d.isCompleted ? "Yes" : "No"}
                        </span>
                        {d.deliveredAt && <small> {formatDate(d.deliveredAt)}</small>}
                      </td>
                      <td>{renderAction(d)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </DashboardShell>
  );
}
