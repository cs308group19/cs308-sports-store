import { ApiError, apiFetch } from "../lib/api";
import type { PricingChange, PricingProduct } from "../utils/pricing";

/** SCRUM-38. Every product, active or not, with its price, discount and sale price. */
export function fetchPricing(expectedUserId: string): Promise<PricingProduct[]> {
  return apiFetch<PricingProduct[]>("/staff/pricing", { expectedUserId });
}

/** Changes one product's list price, discount rate or both. */
export function updatePricing(
  productId: string,
  change: PricingChange,
  expectedUserId: string,
): Promise<PricingProduct> {
  return apiFetch<PricingProduct>(`/staff/pricing/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    body: change,
    expectedUserId,
  });
}

/** Gives several products the same discount, all or nothing. A rate of 0 removes it. */
export function applyDiscount(
  productIds: readonly string[],
  discountRate: number,
  expectedUserId: string,
): Promise<PricingProduct[]> {
  return apiFetch<PricingProduct[]>("/staff/pricing/discount", {
    method: "POST",
    body: { productIds, discountRate },
    expectedUserId,
  });
}

export function pricingErrorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}
