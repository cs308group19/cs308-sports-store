import { ApiError, apiFetch } from "../lib/api";
import type { StaffInvoiceSummary } from "../types/invoice";

export type DeliveryStatus = "processing" | "in_transit" | "delivered" | "cancelled";

/** One row of GET /api/staff/deliveries (backend/src/deliveries/deliveries.types.ts). */
export interface Delivery {
  id: number | string;
  deliveryNumber: string;
  orderId: number | string;
  orderNumber: string;
  invoice?: Pick<StaffInvoiceSummary, "id" | "invoiceNumber"> | null;
  customerId: string;
  /** The customer's profile name and email (SCRUM-127); null when the profile is missing. */
  customerName?: string | null;
  customerEmail?: string | null;
  productId: number | string;
  productName: string;
  /** The size bought; missing for a one-size product or an order from before sizes. */
  size?: string;
  quantity: number;
  totalPrice: number;
  /** The checkout recipient, if supplied by this API version. */
  deliveryRecipient?: string | null;
  deliveryAddress: string;
  status: DeliveryStatus;
  isCompleted: boolean;
  deliveredAt: string | null;
  createdAt: string;
}

/** What PATCH /api/staff/deliveries/:id returns: the updated row and the status of its order. */
export interface DeliveryUpdate {
  delivery: Delivery;
  order: {
    id: number | string;
    orderNumber: string;
    status: DeliveryStatus;
    deliveredAt: string | null;
  };
}

/** SCRUM-34. Product managers only; the backend answers 403 to every other role. */
export function fetchDeliveries(expectedUserId: string): Promise<Delivery[]> {
  return apiFetch<Delivery[]>("/staff/deliveries", { expectedUserId });
}

export function updateDeliveryStatus(
  id: Delivery["id"],
  status: Exclude<DeliveryStatus, "cancelled">,
  expectedUserId: string,
): Promise<DeliveryUpdate> {
  return apiFetch<DeliveryUpdate>(`/staff/deliveries/${encodeURIComponent(String(id))}`, {
    method: "PATCH",
    body: { status },
    expectedUserId,
  });
}

/** The server's own message (for example "A delivery cannot go back ..."), or a generic one. */
export function deliveryErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return "Something went wrong with the deliveries. Please try again.";
}
