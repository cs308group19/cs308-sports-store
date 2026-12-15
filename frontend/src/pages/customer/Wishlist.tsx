import type { Product } from "../../types/models";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ProductCard } from "../../components/ui/ProductCard";

export function Wishlist({
  products: items,
  openProduct,
  addToCart,
  onShop,
  signedIn,
  onSignIn,
  loading,
  error,
  reload,
}: {
  products: Product[];
  openProduct: (p: Product) => void;
  addToCart: (p: Product) => void;
  onShop: () => void;
  signedIn: boolean;
  onSignIn: () => void;
  loading: boolean;
  error: boolean;
  reload: () => void;
}) {
  return (
    <div className="page">
      <div className="page-heading">
        <span className="eyebrow">Saved for later</span>
        <h1>My wishlist</h1>
        {signedIn ? (
          <p>You’ll be notified when saved items go on sale.</p>
        ) : (
          <Button variant="outline" onClick={onSignIn}>Sign in for discount notifications</Button>
        )}
      </div>
      {loading && <p role="status">Loading your wishlist…</p>}
      {error && (
        <div className="empty" role="alert">
          <p>Could not load your wishlist.</p>
          <Button onClick={reload}>Try again</Button>
        </div>
      )}
      {!loading && !error && items.length === 0 && (
        <EmptyState
          icon="heart"
          title="Your wishlist is empty"
          text="Tap the heart on a product page to keep it here."
          action="Start shopping"
          onAction={onShop}
        />
      )}
      {items.length > 0 && (
        <div className="product-grid">
          {items.map((p) => (
            <ProductCard key={p.id} product={p} openProduct={openProduct} addToCart={addToCart} />
          ))}
        </div>
      )}
    </div>
  );
}
