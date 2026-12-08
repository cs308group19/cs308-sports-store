import { apiFetch } from "../lib/api";
import type { CartView } from "../types/models";

export interface CheckoutInput {
  deliveryRecipient: string;
  deliveryAddress: string;
  cardholderName: string;
  cardNumber: string;
  expiry: string;
  cvv: string;
}

export interface CheckoutResponse {
  orderId: string;
  orderNumber: string;
  invoiceId: string;
}

export function placeOrder(
  input: CheckoutInput,
  items: CartView["items"],
  total: number,
  customerId: string,
): Promise<CheckoutResponse> {
  const body = {
    ...input,
    reviewedCart: {
      items: items.map(({ productId, variantId, quantity, lineTotal }) => ({
        productId,
        variantId,
        quantity,
        lineTotalCents: Math.round(lineTotal * 100),
      })),
      totalCents: Math.round(total * 100),
    },
  };
  return apiFetch<CheckoutResponse>("/me/checkout", {
    method: "POST",
    body,
    expectedUserId: customerId,
    // Checkout can spend up to 25 seconds waiting for and running its database transaction.
    timeoutMs: 30_000,
  });
}
