import { useState } from "react";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import type { DiscountNotice } from "../../services/wishlistApi";
import type { Product } from "../../types/models";
import { formatInvoiceDate } from "../../utils/invoiceFormat";

export function DiscountNotices({
  items,
  loading,
  error,
  reload,
  markRead,
  openProduct,
  openWishlist,
}: {
  items: DiscountNotice[];
  loading: boolean;
  error: boolean;
  reload: () => void;
  markRead: (id: string) => Promise<void>;
  openProduct: (id: Product["id"]) => void;
  openWishlist: () => void;
}) {
  const [reading, setReading] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);

  const read = async (id: string) => {
    setReading(id);
    setReadError(null);
    try {
      await markRead(id);
    } catch {
      setReadError("Could not mark the notification as read. Please try again.");
    } finally {
      setReading(null);
    }
  };

  return (
    <div className="page orders-page">
      <div className="orders-heading">
        <h1>Discount notifications</h1>
        {items.length > 0 && <Button variant="outline" onClick={openWishlist}>My wishlist</Button>}
      </div>
      {loading && <p role="status">Loading notifications…</p>}
      {error && (
        <div className="empty" role="alert">
          <p>Could not load your notifications.</p>
          <Button onClick={reload}>Try again</Button>
        </div>
      )}
      {readError && <p role="alert">{readError}</p>}
      {!loading && !error && items.length === 0 && (
        <EmptyState
          icon="bell"
          title="No discount notifications yet"
          text="When a product on your wishlist goes on sale, its discounted price will appear here."
          action="My wishlist"
          onAction={openWishlist}
        />
      )}
      <div className="order-list">
        {items.map(({ id, productId, title, body, isRead, createdAt }) => (
          <article className="order-card" key={id}>
            <div className="order-head">
              <div>
                <h2>{title}</h2>
                <p>{body}</p>
              </div>
              <div className="order-state">
                <time dateTime={createdAt}>{formatInvoiceDate(createdAt)}</time>
                {!isRead && <strong>New</strong>}
              </div>
            </div>
            <div className="order-products">
              {productId !== null && (
                <Button variant="outline" onClick={() => openProduct(productId)}>View product</Button>
              )}
              {!isRead && (
                <Button variant="outline" disabled={reading !== null} onClick={() => void read(id)}>
                  {reading === id ? "Marking as read…" : "Mark as read"}
                </Button>
              )}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
