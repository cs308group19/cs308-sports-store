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
  fetchOrderHistory,
  ORDER_STATUS_LABEL,
  orderErrorMessage,
  orderLineImage,
  trackerStep,
} from "../../services/orderApi";
import { formatInvoiceDate } from "../../utils/invoiceFormat";
import { cancelledMessage, cancelQuestion, canCancel } from "../../utils/orderActions";
import { productStub } from "../../utils/productStub";
import type { OrderHistoryItem, OrderHistoryLine } from "../../types/orderHistory";
import type { Product } from "../../types/models";
import { watchOrderHistory } from "./watchOrderHistory";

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
        <Button variant="outline" disabled={busy} onClick={onKeep}>
          Keep order
        </Button>
      </span>
    </div>
  );
}

/** SCRUM-27. The customer's orders, newest first, each with its status, products and invoice. */
export function Orders({
  customerId,
  notify,
  onOpenInvoice,
  onShop,
  openProduct,
  onReview,
}: {
  customerId: string;
  notify: (message: string) => void;
  onOpenInvoice: (invoiceId: string) => void;
  onShop: () => void;
  openProduct: (p: Product) => void;
  onReview: (line: OrderHistoryLine) => void;
}) {
  const [orders, setOrders] = useState<OrderHistoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** The order waiting for "Yes, cancel order", and the one being cancelled. */
  const [confirming, setConfirming] = useState<OrderHistoryItem["id"] | null>(null);
  const [cancelling, setCancelling] = useState<OrderHistoryItem["id"] | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    setError(null);
    setOrders(null);
    return watchOrderHistory(customerId, setOrders, (caught) => {
      setError(orderErrorMessage(caught));
    });
  }, [customerId, attempt]);

  /**
   * Loads the list again after an action. The background refresh stops once no order is open, so a
   * change made from this page is reloaded here. A failed reload keeps the list on screen.
   */
  async function reload() {
    try {
      const fresh = await fetchOrderHistory(customerId);
      if (mounted.current) setOrders(fresh);
    } catch {
      // The list on screen stays; the next visit loads it again.
    }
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
      // A 409 explains why (for example an item has just shipped).
      if (mounted.current) notify(orderErrorMessage(caught));
    } finally {
      if (mounted.current) {
        setConfirming(null);
        setCancelling(null);
      }
      void reload();
    }
  }

  return (
    <div className="page orders-page">
      <div className="orders-heading">
        <h1>My orders</h1>
        <button className="pill pill-blue" onClick={onShop}>
          Continue shopping →
        </button>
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
                          Qty {line.quantity} · Paid {money(line.unitPricePaid)} each ·{" "}
                          {money(line.lineTotal)}
                        </small>
                        <DiscountDetails listPrice={line.unitListPrice} discountRate={line.discountRate} />
                        {line.review && (
                          <small>
                            Your rating: {line.review.rating}/5
                            {line.review.commentStatus && ` · Comment ${line.review.commentStatus}`}
                          </small>
                        )}
                      </span>
                    </button>
                    {line.delivered && !(line.review?.hasComment ?? Boolean(line.review?.commentStatus)) && (
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={line.review ? `Add a comment for ${line.name}` : `Write a review for ${line.name}`}
                        onClick={() => onReview(line)}
                      >
                        {line.review ? "Add a comment" : "Write a review"}
                      </Button>
                    )}
                  </div>
                ))}
              </div>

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
                  onAsk={() => setConfirming(order.id)}
                  onConfirm={() => void cancel(order)}
                  onKeep={() => setConfirming(null)}
                />
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
