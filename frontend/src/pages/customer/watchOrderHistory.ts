import { fetchOrderHistory } from "../../services/orderApi";
import type { OrderHistoryItem } from "../../types/orderHistory";
import { isReturnInProgress } from "../../utils/returns";
import { type ListWatcher, watchList } from "./watchList";

/**
 * My orders keeps refreshing while something on it can still change without the customer doing
 * anything: an order is processing or in transit, or a return is waiting for the store
 * (requested or received).
 */
export function ordersNeedRefresh(orders: readonly OrderHistoryItem[]): boolean {
  return orders.some(
    (order) =>
      order.status === "processing" ||
      order.status === "in_transit" ||
      order.items.some((line) => line.returns.some(isReturnInProgress)),
  );
}

/** Load the list once, then refresh it while the customer can see something still changing. */
export function watchOrderHistory(
  customerId: string,
  updateOrders: (orders: OrderHistoryItem[]) => void,
  showInitialError: (error: unknown) => void,
): ListWatcher {
  return watchList({
    load: () => fetchOrderHistory(customerId),
    keepRefreshing: ordersNeedRefresh,
    update: updateOrders,
    showInitialError,
  });
}
