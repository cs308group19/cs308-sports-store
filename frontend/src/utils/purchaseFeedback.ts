import type { CartView, CartViewItem, Product } from "../types/models";
import { cartTotals, type CartTotals } from "./cartTotals";

export function cartQuantityFeedback(before: CartView, after: CartView, productId: string) {
  const quantity = after.items.find((line) => line.productId === productId)?.quantity;
  if (quantity === undefined || quantity === before.items.find((line) => line.productId === productId)?.quantity) {
    return null;
  }
  const oldTotals = cartTotals(before.items);
  const newTotals = cartTotals(after.items);
  const amounts = (Object.keys(newTotals) as (keyof CartTotals)[]).filter(
    (key) => newTotals[key] !== oldTotals[key],
  );
  return { productId, amounts };
}

export function rememberPurchasedStock(stock: Map<string, number>, lines: readonly CartViewItem[]) {
  for (const line of lines) stock.set(line.productId, line.stock);
}

export function consumePurchasedStock(stock: Map<string, number>, product: Pick<Product, "id" | "stock">) {
  const id = String(product.id);
  const previous = stock.get(id);
  stock.delete(id);
  return previous !== undefined && previous !== product.stock;
}
