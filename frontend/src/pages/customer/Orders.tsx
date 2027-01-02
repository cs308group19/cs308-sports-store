import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/Button";
import { DiscountDetails } from "../../components/ui/DiscountDetails";
import { EmptyState } from "../../components/ui/EmptyState";
import { ProductImage } from "../../components/ui/ProductImage";
import { Skeleton } from "../../components/ui/Skeleton";
import { Tracker } from "../../components/ui/Tracker";
import { cataloguePhoto } from "../../services/cataloguePhoto";
import { money } from "../../utils/format";
import {
  cancelOrder,
  ORDER_STATUS_LABEL,
  orderErrorMessage,
  orderLineImage,
  trackerStep,
} from "../../services/orderApi";
import { formatInvoiceDate } from "../../utils/invoiceFormat";
import { requestReturn } from "../../services/returnApi";
import {
  cancelBlockedText,
  cancelledMessage,
  cancelQuestion,
  canCancel,
  canReview,
  deliveredBeforeOrder,
} from "../../utils/orderActions";
import {
  buildReturnRequest,
  canReturn,
  lineRefundText,
  requestedMessage,
  RETURN_WORDING,
  returnBadgeClass,
  returnDetailsText,
  type ReturnDraft,
  returnLineText,
  returnsClosedText,
  returnsInProgress,
  returnsInProgressText,
  startDraft,
} from "../../utils/returns";
import { productStub } from "../../utils/productStub";
import type { OrderHistoryItem, OrderHistoryLine } from "../../types/orderHistory";
import type { Product } from "../../types/models";
import { ReturnForm } from "./ReturnForm";
import type { ListWatcher } from "./watchList";
import { watchOrderHistory } from "./watchOrderHistory";
import type { Notify } from "../../components/ui/Toast";

/**
 * SCRUM-44. "Cancel order", shown only when the server says the order can be cancelled. The first
 * click asks on the page itself (no browser dialog); "Yes, cancel order" sends the cancel.
 */
export function CancelOrderControl({
  order,
  confirming,
  busy,
  onAsk,
  onConfirm,
  onKeep,
}: {
  order: Pick<OrderHistoryItem, "orderNumber" | "total" | "cancellable">;
  confirming: boolean;
  busy: boolean;
  onAsk: () => void;
  onConfirm: () => void;
  onKeep: () => void;
}) {
  if (!canCancel(order)) return null;
  if (!confirming) {
    return (
      <Button variant="outline" onClick={onAsk}>
        Cancel order
      </Button>
    );
  }
  return (
    <div className="order-confirm" role="group" aria-label={`Cancel order ${order.orderNumber}`}>
      <p>{cancelQuestion(order)}</p>
      <span className="button-group">
        <Button variant="dark" disabled={busy} onClick={onConfirm}>
          {busy ? "Cancelling..." : "Yes, cancel order"}
        </Button>
        {/* The safe answer has the focus, so Enter right after the click keeps the order. */}
        <Button variant="outline" disabled={busy} onClick={onKeep} autoFocus>
          Keep order
        </Button>
      </span>
    </div>
  );
}

/**
 * The reason a cancel of this order failed (for example "an item has just shipped"). It stays on
 * the page, outside CancelOrderControl, which disappears once the order cannot be cancelled.
 */
export function OrderActionError({ message }: { message: string }) {
  return (
    <p role="alert" className="return-form-error">
      {message}
    </p>
  );
}

/**
 * Under the order's buttons: a failed cancel's reason, or else why a "Processing" order has no
 * "Cancel order" (an item has already shipped). Only one of them, the error first. A cancelled
 * order shows neither: a cancel that failed because another tab had already cancelled it says so
 * in the toast, and the card already says Cancelled.
 */
export function OrderActionNote({
  order,
  error,
}: {
  order: Pick<OrderHistoryItem, "status" | "cancellable">;
  error: string | null;
}) {
  if (order.status === "cancelled") return null;
  if (error) return <OrderActionError message={error} />;
  const blocked = cancelBlockedText(order);
  return blocked ? <small className="order-cancel-blocked">{blocked}</small> : null;
}

/** "Delivered" on a line that has arrived while the rest of the order is still on its way. */
export function LineDeliveredLabel({
  order,
  line,
}: {
  order: Pick<OrderHistoryItem, "status">;
  line: Pick<OrderHistoryLine, "delivered">;
}) {
  if (!deliveredBeforeOrder(order, line)) return null;
  return <span className="status return-badge green line-delivered">Delivered</span>;
}

/**
 * SCRUM-45. Under a product: one block per return (badge, what happens next, this item's refund
 * and a small reference), or that returns are closed. The amounts are this line's part of the return.
 */
export function LineReturns({
  order,
  line,
  now,
}: {
  order: Pick<OrderHistoryItem, "status" | "returnDeadline">;
  line: Pick<OrderHistoryLine, "delivered" | "returns">;
  now: Date;
}) {
  const closed = returnsClosedText(order, line, now);
  if (line.returns.length === 0 && !closed) return null;
  return (
    <ul className="order-line-returns">
      {line.returns.map((entry) => {
        const refund = lineRefundText(entry);
        return (
          <li key={entry.id} className="line-return">
            <span className={returnBadgeClass(entry.status)}>{RETURN_WORDING[entry.status].badge}</span>
            <span className="line-return-text">{returnLineText(entry, order.status)}</span>
            {refund && <b className="line-return-refund">{refund}</b>}
            <small className="line-return-details">{returnDetailsText(entry)}</small>
          </li>
        );
      })}
      {closed && <li className="return-closed">{closed}</li>}
    </ul>
  );
}

/** SCRUM-27. The customer's orders, newest first, each with its status, products and invoice. */
export function Orders({
  customerId,
  notify,
  onOpenInvoice,
  onShop,
  onReturns,
  openProduct,
  onReview,
}: {
  customerId: string;
  notify: Notify;
  onOpenInvoice: (invoiceId: string) => void;
  onShop: () => void;
  /** Opens My returns. */
  onReturns: () => void;
  openProduct: (p: Product) => void;
  onReview: (line: OrderHistoryLine) => void;
}) {
  const [orders, setOrders] = useState<OrderHistoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** The order waiting for "Yes, cancel order", and the one being cancelled. */
  const [confirming, setConfirming] = useState<OrderHistoryItem["id"] | null>(null);
  const [cancelling, setCancelling] = useState<OrderHistoryItem["id"] | null>(null);
  /** The order whose cancel failed, and why. Cleared by its next Cancel order or Return click. */
  const [actionError, setActionError] = useState<{ orderId: OrderHistoryItem["id"]; message: string } | null>(
    null,
  );
  /** SCRUM-45. The order whose return form is open, what is typed in it, and whether it is being sent. */
  const [returning, setReturning] = useState<{
    orderId: OrderHistoryItem["id"];
    draft: ReturnDraft;
    error: string | null;
  } | null>(null);
  const [sendingReturn, setSendingReturn] = useState(false);
  const mounted = useRef(true);
  /** The live list: refresh() loads it again after an action and keeps it refreshing if needed. */
  const watcher = useRef<ListWatcher | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    setError(null);
    setOrders(null);
    const live = watchOrderHistory(customerId, setOrders, (caught) => {
      setError(orderErrorMessage(caught));
    });
    watcher.current = live;
    return () => {
      watcher.current = null;
      live();
    };
  }, [customerId, attempt]);

  /**
   * Loads the list again after an action. The background refresh may have stopped (nothing was
   * open), so this also starts it again when, for example, a new return now waits for the store.
   * A failed reload keeps the list on screen.
   */
  function reload() {
    watcher.current?.refresh();
  }

  async function cancel(order: OrderHistoryItem) {
    setCancelling(order.id);
    try {
      const result = await cancelOrder(order.id, customerId);
      if (!mounted.current) return;
      setOrders((current) =>
        current?.map((row) => (row.id === order.id ? { ...row, status: result.status, cancellable: false } : row)) ??
        current,
      );
      notify(cancelledMessage(result));
    } catch (caught) {
      // A 409 explains why (for example an item has just shipped). It stays on the order too.
      const message = orderErrorMessage(caught, "Could not cancel the order. Please try again.");
      if (mounted.current) {
        setActionError({ orderId: order.id, message });
        notify(message, "warning");
      }
    } finally {
      // Only this order's box and "Cancelling..." end: a box open on another order stays.
      if (mounted.current) {
        setConfirming((current) => (current === order.id ? null : current));
        setCancelling((current) => (current === order.id ? null : current));
      }
      reload();
    }
  }

  /** A click on Cancel order or Return of this order clears its old error. */
  function clearActionError(order: OrderHistoryItem) {
    setActionError((current) => (current?.orderId === order.id ? null : current));
  }

  function openReturn(order: OrderHistoryItem, line: OrderHistoryLine) {
    clearActionError(order);
    setReturning((current) =>
      current?.orderId === order.id
        ? { ...current, draft: { ...current.draft, chosen: { ...current.draft.chosen, [String(line.id)]: "1" } } }
        : { orderId: order.id, draft: startDraft(line), error: null },
    );
  }

  async function sendReturn(order: OrderHistoryItem) {
    if (!returning) return;
    const built = buildReturnRequest(order, returning.draft);
    if ("error" in built) {
      setReturning({ ...returning, error: built.error });
      return;
    }
    setSendingReturn(true);
    try {
      const saved = await requestReturn(order.id, built.body, customerId);
      if (!mounted.current) return;
      setReturning(null);
      notify(requestedMessage(saved));
    } catch (caught) {
      // A 409 explains why (for example the return window has just closed).
      const message = orderErrorMessage(caught, "Could not send the return request. Please try again.");
      if (mounted.current) {
        setReturning((current) => current && { ...current, error: message });
        notify(message, "warning");
      }
    } finally {
      if (mounted.current) setSendingReturn(false);
      reload();
    }
  }

  const now = new Date();

  return (
    <div className="page orders-page">
      <div className="orders-heading">
        <h1>My orders</h1>
        <span className="button-group">
          <button className="pill pill-line" onClick={onReturns}>
            My returns
          </button>
          <button className="pill pill-blue" onClick={onShop}>
            Continue shopping →
          </button>
        </span>
      </div>

      {error && (
        <div className="empty" role="alert">
          <p>{error}</p>
          <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
        </div>
      )}
      {!error && orders === null && (
        <div className="order-list">
          <span className="sr-only" role="status">
            Loading your orders
          </span>
          <Skeleton className="order-skeleton" />
          <Skeleton className="order-skeleton" />
        </div>
      )}
      {orders?.length === 0 && (
        <EmptyState
          icon="truck"
          title="No orders yet"
          text="When you place an order, you can follow its delivery here."
          action="Start shopping"
          onAction={onShop}
        />
      )}

      <div className="order-list">
        {orders?.map((order) => {
          const step = trackerStep(order.status);
          const inProgress = returnsInProgressText(returnsInProgress(order));
          return (
            <article className="order-card" key={order.id}>
              <div className="order-head">
                <div>
                  <span className="order-number">ORDER {order.orderNumber}</span>
                  <b>
                    {formatInvoiceDate(order.placedAt)} · {money(order.total)}
                  </b>
                </div>
                <div className="order-state">
                  <small>Status</small>
                  <strong className={order.status}>{ORDER_STATUS_LABEL[order.status]}</strong>
                  {inProgress && <small className="order-returns-note">{inProgress}</small>}
                </div>
              </div>

              {step && <Tracker status={step} />}

              <div className="order-products">
                {order.items.map((line) => (
                  <div className="order-product-line" key={line.id}>
                    <button
                      type="button"
                      className="order-product-open"
                      onClick={() =>
                        openProduct(
                          productStub({
                            id: line.productId,
                            name: line.name,
                            price: line.unitPricePaid,
                            image: orderLineImage(line),
                            model: line.model,
                          }),
                        )
                      }
                    >
                      <ProductImage
                        src={orderLineImage(line)}
                        fallbackSrc={line.model ? cataloguePhoto(line.model) : undefined}
                        sizes="56px"
                        alt=""
                        width="56"
                        height="56"
                      />
                      <span>
                        <b>{line.name}</b>
                        <small>
                          {line.size && `Size ${line.size} · `}Qty {line.quantity} · Paid {money(line.unitPricePaid)} each ·{" "}
                          {money(line.lineTotal)}
                        </small>
                        <DiscountDetails listPrice={line.unitListPrice} discountRate={line.discountRate} />
                        <LineDeliveredLabel order={order} line={line} />
                        {line.review && (
                          <small>
                            Your rating: {line.review.rating}/5
                            {line.review.commentStatus && ` · Comment ${line.review.commentStatus}`}
                          </small>
                        )}
                      </span>
                    </button>
                    {canReview(order, line) && (
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={line.review ? `Add a comment for ${line.name}` : `Write a review for ${line.name}`}
                        onClick={() => onReview(line)}
                      >
                        {line.review ? "Add a comment" : "Write a review"}
                      </Button>
                    )}
                    {canReturn(line) && (
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={`Return ${line.name}`}
                        disabled={sendingReturn}
                        onClick={() => openReturn(order, line)}
                      >
                        Return
                      </Button>
                    )}
                    <LineReturns order={order} line={line} now={now} />
                  </div>
                ))}
              </div>

              {returning?.orderId === order.id && (
                <ReturnForm
                  order={order}
                  draft={returning.draft}
                  busy={sendingReturn}
                  error={returning.error}
                  onChange={(draft) => setReturning({ ...returning, draft, error: null })}
                  onSubmit={() => void sendReturn(order)}
                  onClose={() => setReturning(null)}
                />
              )}

              <div className="order-actions">
                {order.invoiceId != null && (
                  <Button variant="outline" onClick={() => onOpenInvoice(String(order.invoiceId))}>
                    View invoice
                  </Button>
                )}
                <CancelOrderControl
                  order={order}
                  confirming={confirming === order.id}
                  busy={cancelling === order.id}
                  onAsk={() => {
                    clearActionError(order);
                    setConfirming(order.id);
                  }}
                  onConfirm={() => void cancel(order)}
                  onKeep={() => setConfirming(null)}
                />
                <OrderActionNote
                  order={order}
                  error={actionError?.orderId === order.id ? actionError.message : null}
                />
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
