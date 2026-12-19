import { apiFetch } from "../lib/api";
import type { CustomerReturn } from "../types/returns";

export interface ReturnRequestBody {
  items: Array<{ orderItemId: string; quantity: number }>;
  reason: string;
}

/** SCRUM-45. Asks to return delivered products of one of the signed-in customer's orders. */
export function requestReturn(
  orderId: number | string,
  body: ReturnRequestBody,
  customerId: string,
): Promise<CustomerReturn> {
  return apiFetch<CustomerReturn>(`/me/orders/${encodeURIComponent(String(orderId))}/returns`, {
    method: "POST",
    body,
    expectedUserId: customerId,
  });
}
