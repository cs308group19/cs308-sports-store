import { ApiError, apiFetch } from "../lib/api";
import { getGuestToken } from "../lib/guestToken";
import type { CartView, Product } from "../types/models";

const TOKEN_HEADER = "x-cart-token";

/** Signed-in customers use /me/cart. Visitors use /cart and send their guest token. */
function route(userId: string | null, path: string): string {
  return userId ? `/me/cart${path}` : `/cart${path}`;
}

function guestOptions() {
  return { auth: false, headers: { [TOKEN_HEADER]: getGuestToken() } };
}

function request(
  userId: string | null,
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<CartView> {
  return userId
    ? apiFetch<CartView>(route(userId, path), { ...options, expectedUserId: userId })
    : apiFetch<CartView>(route(null, path), { ...options, ...guestOptions() });
}

export function fetchCart(userId: string | null): Promise<CartView> {
  return request(userId, "");
}

export function addCartItem(
  productId: Product["id"],
  userId: string | null,
  variantId?: string,
): Promise<CartView> {
  return request(userId, "/items", { method: "POST", body: { productId: String(productId), variantId } });
}

function linePath(productId: string, variantId?: string) {
  return `/items/${productId}${variantId ? `?variantId=${encodeURIComponent(variantId)}` : ""}`;
}

export function setCartQuantity(
  productId: string,
  quantity: number,
  userId: string | null,
  variantId?: string,
): Promise<CartView> {
  return request(userId, linePath(productId, variantId), { method: "PATCH", body: { quantity } });
}

export function removeCartItem(productId: string, userId: string | null, variantId?: string): Promise<CartView> {
  return request(userId, linePath(productId, variantId), { method: "DELETE" });
}

/** Moves the guest cart into the signed-in customer's cart. Call right after login. */
export function mergeGuestCart(userId: string): Promise<CartView> {
  return apiFetch<CartView>("/me/cart/merge", {
    method: "POST",
    expectedUserId: userId,
    headers: { [TOKEN_HEADER]: getGuestToken() },
  });
}

export function cartErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return "Something went wrong with your cart. Please try again.";
}
