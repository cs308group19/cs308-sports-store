import { useLayoutEffect, useRef, useState } from "react";
import type { CartView, CartViewItem, Product } from "../../types/models";
import { type View } from "../../app/navigation";
import { Button } from "../../components/ui/Button";
import { DiscountDetails } from "../../components/ui/DiscountDetails";
import { EmptyState } from "../../components/ui/EmptyState";
import { ProductImage } from "../../components/ui/ProductImage";
import { prefersReducedMotion, REDUCED_MOTION, useMediaQuery } from "../../hooks/useMediaQuery";
import { cataloguePhoto } from "../../services/cataloguePhoto";
import { cartLineImage } from "../../services/productPhotos";
import { cartTotals, type CartTotals } from "../../utils/cartTotals";
import { cartLineKey, nextCartQuantity } from "../../utils/cartUpdates";
import { money } from "../../utils/format";
import { productStub } from "../../utils/productStub";
import { cartQuantityFeedback } from "../../utils/purchaseFeedback";

type CartFeedback = {
  cart: CartView;
  id: number;
  lineKey: string;
  amounts: (keyof CartTotals)[];
};

export function Cart({
  cart,
  changeQuantity,
  mutating,
  removeItem,
  navigate,
  openProduct,
}: {
  cart: CartView;
  changeQuantity: (lineKey: string, delta: -1 | 1, onUpdated: (cart: CartView) => void) => void;
  mutating: boolean;
  removeItem: (productId: string, variantId?: string) => void;
  navigate: (v: View) => void;
  openProduct: (p: Product) => void;
}) {
  const [feedback, setFeedback] = useState<CartFeedback | null>(null);
  const displayedCart = useRef(cart);
  const reducedMotion = useMediaQuery(REDUCED_MOTION);
  useLayoutEffect(() => {
    displayedCart.current = cart;
  }, [cart]);
  useLayoutEffect(() => {
    if (reducedMotion) setFeedback(null);
  }, [reducedMotion]);

  const updateQuantity = (lineKey: string, delta: -1 | 1) => {
    changeQuantity(lineKey, delta, (updated) => {
      if (prefersReducedMotion()) return;
      const changes = cartQuantityFeedback(displayedCart.current, updated, lineKey);
      if (changes) {
        setFeedback((current) => ({ ...changes, cart: updated, id: (current?.id ?? 0) + 1 }));
      }
    });
  };

  const pulse = feedback?.cart === cart ? feedback : null;
  // The same amounts as the checkout page, worked out in cents (utils/cartTotals.ts).
  const totals = cartTotals(cart.items);
  const amount = (field: keyof CartTotals) => {
    const key = pulse?.amounts.includes(field) ? pulse.id : null;
    const text = field === "delivery" && totals.delivery === 0 ? "Free" : money(totals[field]);
    return <b key={key ?? "steady"} className={key === null ? undefined : "feedback-value"}>{text}</b>;
  };
  const open = (line: CartViewItem) =>
    openProduct(
      productStub({
        id: line.productId,
        name: line.name,
        price: line.price,
        image: cartLineImage(line),
        model: line.model,
      }),
    );
  return (
    <div className="page narrow">
      <div className="page-heading">
        <span className="eyebrow">Your selection</span>
        <h1>Shopping cart</h1>
      </div>
      {cart.items.length === 0 ? (
        <EmptyState
          icon="bag"
          title="Your cart is empty"
          text="Pick your game and add the gear you need."
          action="Start shopping"
          onAction={() => navigate("shop")}
        />
      ) : (
        <div className="cart-layout">
          <div className="cart-list">
            {cart.items.map((line) => (
              <article className="cart-line" key={cartLineKey(line)}>
                <button className="cart-photo" aria-label={`View ${line.name}`} onClick={() => open(line)}>
                  <ProductImage
                    src={cartLineImage(line)}
                    variants={line.imageVariants}
                    fallbackSrc={line.model ? cataloguePhoto(line.model) : undefined}
                    sizes="110px"
                    alt=""
                    width="110"
                    height="110"
                  />
                </button>
                <div>
                  <h3>
                    <button onClick={() => open(line)}>{line.name}</button>
                  </h3>
                  {line.size && <small>Size {line.size}</small>}
                  <div className="cart-line-price">
                    <b><span className="sr-only">Unit price </span>{money(line.price)}</b>
                    <DiscountDetails listPrice={line.listPrice} discountRate={line.discountRate} />
                  </div>
                  {line.needsSize ? (
                    <small>Remove this line and choose a size on the product page.</small>
                  ) : line.quantity >= line.stock && (
                    <small>{line.stock ? `Only ${line.stock} left in stock` : "Sold out"}</small>
                  )}
                </div>
                <div className="quantity">
                  <button
                    aria-label="Decrease quantity"
                    disabled={nextCartQuantity(line, -1) === null}
                    onClick={() => updateQuantity(cartLineKey(line), -1)}
                  >
                    −
                  </button>
                  <span
                    key={pulse?.lineKey === cartLineKey(line) ? pulse.id : "steady"}
                    className={pulse?.lineKey === cartLineKey(line) ? "feedback-value" : undefined}
                  >
                    {line.quantity}
                  </span>
                  <button
                    aria-label="Increase quantity"
                    disabled={nextCartQuantity(line, 1) === null}
                    onClick={() => updateQuantity(cartLineKey(line), 1)}
                  >
                    +
                  </button>
                </div>
                <button className="remove" onClick={() => removeItem(line.productId, line.variantId)}>
                  Remove
                </button>
              </article>
            ))}
          </div>
          <aside className="summary">
            <h2>Order summary</h2>
            <div>
              <span>Subtotal</span>
              {amount("subtotal")}
            </div>
            <div>
              <span>Delivery</span>
              {amount("delivery")}
            </div>
            <div>
              <span>Taxes</span>
              {amount("tax")}
            </div>
            <div className="total">
              <span>Total</span>
              {amount("total")}
            </div>
            <Button disabled={mutating || !cart.items.length} onClick={() => navigate("checkout")}>
              Continue to checkout
            </Button>
            <button className="text-button" onClick={() => navigate("shop")}>
              Keep shopping
            </button>
          </aside>
        </div>
      )}
    </div>
  );
}
