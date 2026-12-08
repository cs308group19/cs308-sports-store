import type { CartView, CartViewItem, Product } from "../types/models";
import { cartTotals, type CartTotals } from "./cartTotals";
import { cartLineKey } from "./cartUpdates";

export function cartQuantityFeedback(before: CartView, after: CartView, lineKey: string) {
  const quantity = after.items.find((line) => cartLineKey(line) === lineKey)?.quantity;
  if (quantity === undefined || quantity === before.items.find((line) => cartLineKey(line) === lineKey)?.quantity) {
    return null;
  }
  const oldTotals = cartTotals(before.items);
  const newTotals = cartTotals(after.items);
  const amounts = (Object.keys(newTotals) as (keyof CartTotals)[]).filter(
    (key) => newTotals[key] !== oldTotals[key],
  );
  return { lineKey, amounts };
}

export function rememberPurchasedStock(stock: Map<string, number>, lines: readonly CartViewItem[]) {
  for (const line of lines) stock.set(cartLineKey(line), line.stock);
}

export function consumePurchasedStock(stock: Map<string, number>, product: Pick<Product, "id" | "stock" | "sizes">) {
  const productId = String(product.id);
  let changed = false;
  const lines = product.sizes?.length
    ? product.sizes.map((size) => ({ key: cartLineKey({ productId, variantId: size.id }), stock: size.stock }))
    : [{ key: productId, stock: product.stock }];
  for (const line of lines) {
    const previous = stock.get(line.key);
    stock.delete(line.key);
    if (previous !== undefined && previous !== line.stock) changed = true;
  }
  return changed;
}
