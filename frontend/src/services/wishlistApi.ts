import { apiFetch } from "../lib/api";
import type { Product } from "../types/models";
import { type ProductSummaryResponse, toProduct } from "./productApi";

const GUEST_MERGE_BATCH_SIZE = 100;

export async function fetchWishlist(userId: string): Promise<Product[]> {
  const rows = await apiFetch<ProductSummaryResponse[]>("/me/wishlist", {
    expectedUserId: userId,
  });
  return rows.map(toProduct);
}

export async function changeWishlistItem(
  userId: string,
  productId: Product["id"],
  saved: boolean,
): Promise<Product[]> {
  const rows = await apiFetch<ProductSummaryResponse[]>(`/me/wishlist/items/${productId}`, {
    method: saved ? "PUT" : "DELETE",
    expectedUserId: userId,
  });
  return rows.map(toProduct);
}

export async function mergeGuestWishlist(userId: string, items: readonly Product[]): Promise<Product[]> {
  const productIds = items.map(({ id }) => String(id));
  let rows: ProductSummaryResponse[] = [];
  for (let start = 0; start < productIds.length; start += GUEST_MERGE_BATCH_SIZE) {
    rows = await apiFetch<ProductSummaryResponse[]>("/me/wishlist/merge", {
      method: "POST",
      expectedUserId: userId,
      body: { productIds: productIds.slice(start, start + GUEST_MERGE_BATCH_SIZE) },
    });
  }
  return rows.map(toProduct);
}

export interface DiscountNotice {
  id: string;
  productId: Product["id"] | null;
  title: string;
  body: string;
  isRead: boolean;
  createdAt: string;
}

export function fetchDiscountNotices(userId: string): Promise<DiscountNotice[]> {
  return apiFetch<DiscountNotice[]>("/me/notifications/discounts", { expectedUserId: userId });
}

export async function markDiscountNoticeRead(userId: string, id: string): Promise<void> {
  await apiFetch<unknown>(`/me/notifications/discounts/${id}/read`, {
    method: "PATCH",
    expectedUserId: userId,
  });
}
