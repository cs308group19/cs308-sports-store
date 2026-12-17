import { fetchOrderHistory } from "../../services/orderApi";
import type { OrderHistoryItem } from "../../types/orderHistory";

const REFRESH_MS = 10_000;

/** Load the list once, then refresh it while the customer can see open orders. */
export function watchOrderHistory(
  customerId: string,
  updateOrders: (orders: OrderHistoryItem[]) => void,
  showInitialError: (error: unknown) => void,
): () => void {
  let active = true;
  let inFlight = false;
  let hasOpenOrders = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function onVisibilityChange() {
    clearTimeout(timer);
    if (!document.hidden) void load();
  }

  function stopRefreshing() {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  }

  async function load(initial = false) {
    if (!active || inFlight || (!initial && document.hidden)) return;
    inFlight = true;
    try {
      const orders = await fetchOrderHistory(customerId);
      if (!active) return;
      hasOpenOrders = orders.some(({ status }) => status === "processing" || status === "in_transit");
      if (hasOpenOrders && initial) {
        document.addEventListener("visibilitychange", onVisibilityChange);
      } else if (!hasOpenOrders) {
        stopRefreshing();
      }
      updateOrders(orders);
    } catch (error) {
      // Keep the last successful list on screen if a background request fails.
      if (active && initial) showInitialError(error);
    } finally {
      inFlight = false;
      // The next timer starts after this request settles, including on a slow or failing network.
      if (active && hasOpenOrders && !document.hidden) {
        timer = setTimeout(() => void load(), REFRESH_MS);
      }
    }
  }

  // StrictMode can immediately clean up the first effect before the page settles.
  queueMicrotask(() => void load(true));
  return () => {
    active = false;
    stopRefreshing();
  };
}
