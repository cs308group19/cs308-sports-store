import type { OrderStatus } from './delivery.rules.js';

/** One row of the product manager's delivery list. */
export interface DeliveryRow {
  id: number | string;
  deliveryNumber: string;
  orderId: number | string;
  orderNumber: string;
  customerId: string;
  /** Profile.fullName and Profile.email of the customer; null when the profile is missing. */
  customerName: string | null;
  customerEmail: string | null;
  productId: number | string;
  productName: string;
  /** The size bought; left out when the order line has none. */
  size?: string;
  quantity: number;
  totalPrice: number;
  deliveryAddress: string;
  status: OrderStatus;
  isCompleted: boolean;
  deliveredAt: string | null;
  createdAt: string;
}

/** The updated delivery and the status its order has now. */
export interface DeliveryUpdateResult {
  delivery: DeliveryRow;
  order: {
    id: number | string;
    orderNumber: string;
    status: OrderStatus;
    deliveredAt: string | null;
  };
}
