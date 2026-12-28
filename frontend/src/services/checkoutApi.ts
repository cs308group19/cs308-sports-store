import { ApiError, apiFetch } from "../lib/api";
import type { CartView } from "../types/models";

export interface CheckoutInput {
  deliveryRecipient: string;
  deliveryAddress: string;
  cardholderName: string;
  cardNumber: string;
  expiry: string;
  cvv: string;
  /**
   * SCRUM-124. Sent only when the customer has no tax ID on file yet. The first order saves it to
   * the profile; later orders leave it out.
   */
  taxId?: string;
  /** The customer's own address. Sent only for a gift while the profile has no home address. */
  homeAddress?: string;
}

/** The backend's answer when an order needs a tax ID that the profile does not have. */
export const TAX_ID_REQUIRED_MESSAGE = "Enter your tax ID to place an order.";

/** True when checkout was refused only because a tax ID is missing, so the form should ask for it. */
export function isTaxIdRequired(error: unknown): boolean {
  return error instanceof ApiError && error.status === 400 && error.message === TAX_ID_REQUIRED_MESSAGE;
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
