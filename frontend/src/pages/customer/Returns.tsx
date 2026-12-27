import { useEffect, useState } from "react";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Skeleton } from "../../components/ui/Skeleton";
import { orderErrorMessage } from "../../services/orderApi";
import { listMyReturns } from "../../services/returnApi";
import type { CustomerReturn } from "../../types/returns";
import { money } from "../../utils/format";
import { formatInvoiceDate } from "../../utils/invoiceFormat";
import {
  RETURN_WORDING,
  returnBadgeClass,
  returnEmailNote,
  returnLineText,
  returnsNeedRefresh,
} from "../../utils/returns";
import { watchList } from "./watchList";

/** SCRUM-45. One return on My returns: its status, products, refund, dates, reasons and reference. */
export function ReturnCard({ entry, onOrders }: { entry: CustomerReturn; onOrders: () => void }) {
  const wording = RETURN_WORDING[entry.status];
  const emailed = returnEmailNote(entry);
  return (
    <article className="order-card return-card">
      <div className="return-card-head">
        <span className={returnBadgeClass(entry.status)}>{wording.badge}</span>
        <p className="return-card-line">{returnLineText(entry, entry.orderStatus)}</p>
        {emailed && <small className="return-card-emailed">{emailed}</small>}
      </div>

      <ul className="return-card-items">
        {entry.items.map((item) => (
          <li key={item.id}>
            <b>
              {item.productName} × {item.quantity}
            </b>
            <small>
              {item.size && `Size ${item.size} · `}Paid {money(item.unitPricePaid)} each
            </small>
          </li>
        ))}
      </ul>

      {entry.status !== "rejected" && (
        <p className="return-card-total">
          <b>Refund total: {money(entry.refundAmount)}</b>
          <small>includes {money(entry.taxTotal)} tax</small>
        </p>
      )}

      <div className="return-card-facts">
        <p>Requested {formatInvoiceDate(entry.requestedAt)}</p>
        <p>
          Order{" "}
          <button type="button" className="text-button return-card-order" onClick={onOrders}>
            {entry.orderNumber}
          </button>
        </p>
        <p>
          <b>Your reason:</b> {entry.reason}
        </p>
      </div>

      <small className="return-card-ref">Ref. {entry.returnNumber}</small>
    </article>
  );
}

/**
 * The list part of My returns, separate so it can be tested: loading (returns is null), an error
 * with "Try again", nothing yet, or one card per return, newest first as the server sends them.
 */
export function ReturnsList({
  returns,
  error,
  onRetry,
  onOrders,
}: {
  returns: CustomerReturn[] | null;
  error: string | null;
  onRetry: () => void;
  onOrders: () => void;
}) {
  if (error) {
    return (
      <div className="empty" role="alert">
        <p>{error}</p>
        <Button onClick={onRetry}>Try again</Button>
      </div>
    );
  }
  if (returns === null) {
    return (
      <div className="order-list">
        <span className="sr-only" role="status">
          Loading your returns
        </span>
        <Skeleton className="order-skeleton" />
        <Skeleton className="order-skeleton" />
      </div>
    );
  }
  if (returns.length === 0) {
    return (
      <EmptyState
        icon="truck"
        title="No returns yet."
        text="You can return delivered products within 30 days of purchase from My orders."
        action="My orders"
        onAction={onOrders}
      />
    );
  }
  return (
    <div className="order-list">
      {returns.map((entry) => (
        <ReturnCard key={entry.id} entry={entry} onOrders={onOrders} />
      ))}
    </div>
  );
}

/**
 * SCRUM-45. My returns: every return of the signed-in customer. It refreshes every 10 seconds
 * while a return is still waiting for the store, so an approval shows without a reload.
 */
export function Returns({ customerId, onOrders }: { customerId: string; onOrders: () => void }) {
  const [returns, setReturns] = useState<CustomerReturn[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setError(null);
    setReturns(null);
    return watchList({
      load: () => listMyReturns(customerId),
      keepRefreshing: returnsNeedRefresh,
      update: setReturns,
      showInitialError: (caught) => setError(orderErrorMessage(caught)),
    });
  }, [customerId, attempt]);

  return (
    <div className="page orders-page returns-page">
      <div className="orders-heading">
        <h1>My returns</h1>
      </div>
      <ReturnsList returns={returns} error={error} onRetry={() => setAttempt((n) => n + 1)} onOrders={onOrders} />
    </div>
  );
}
