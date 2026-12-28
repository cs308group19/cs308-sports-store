import type { CartViewItem } from "../types/models";

export function cartLineKey({ productId, variantId }: Pick<CartViewItem, "productId" | "variantId">): string {
  return variantId ? `${productId}:${variantId}` : productId;
}

// Keep this in sync with MAX_QUANTITY_PER_ITEM in the cart API.
const MAX_QUANTITY_PER_ITEM = 99;

export function nextCartQuantity(line: Pick<CartViewItem, "quantity" | "stock">, delta: -1 | 1): number | null {
  const max = Math.min(line.stock, MAX_QUANTITY_PER_ITEM);
  const quantity = delta === -1 ? Math.min(line.quantity - 1, max) : line.quantity + 1;
  return quantity >= 1 && quantity <= max ? quantity : null;
}

/** Cart endpoints return full snapshots. Apply them in request order, including login merge. */
export function createCartQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    enqueue<T>(run: () => Promise<T>): Promise<T> {
      const result = tail.then(run);
      tail = result.catch(() => undefined);
      return result;
    },
  };
}
