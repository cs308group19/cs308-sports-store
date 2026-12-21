import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchOrderHistory } from "../../services/orderApi";
import type { OrderHistoryItem, OrderHistoryLine, OrderHistoryReturn } from "../../types/orderHistory";
import { ordersNeedRefresh, watchOrderHistory } from "./watchOrderHistory";

vi.mock("../../services/orderApi", () => ({ fetchOrderHistory: vi.fn() }));

const loadOrders = vi.mocked(fetchOrderHistory);
const refreshMs = 10_000;

const line: OrderHistoryLine = {
  id: "1",
  productId: "3",
  name: "Trail shoes",
  model: null,
  imageUrl: null,
  quantity: 1,
  unitPricePaid: 60,
  lineTotal: 60,
  delivered: false,
  returnableQuantity: 0,
  returns: [],
  review: null,
};
const openOrder: OrderHistoryItem = {
  id: "31",
  orderNumber: "RLY-31",
  status: "processing",
  placedAt: "2026-12-10T12:00:00Z",
  total: 120,
  cancellable: true,
  returnDeadline: "2027-01-09T21:00:00.000Z",
  invoiceId: "81",
  items: [line, { ...line, id: "2", productId: "4", name: "Rack bag" }],
};
const partialOrder: OrderHistoryItem = {
  ...openOrder,
  items: [{ ...line, delivered: true }, openOrder.items[1]],
};
const deliveredOrder: OrderHistoryItem = {
  ...partialOrder,
  status: "delivered",
  items: partialOrder.items.map((item) => ({ ...item, delivered: true })),
};

const pendingReturn: OrderHistoryReturn = {
  id: "9",
  returnNumber: "RET-9",
  status: "requested",
  quantity: 1,
  priceTotal: 60,
  taxShare: 4.8,
  refundAmount: 64.8,
  refundedAt: null,
  rejectionReason: null,
};
/** A delivered order with one return: open while the store has not refunded or rejected it. */
const withReturn = (status: OrderHistoryReturn["status"]): OrderHistoryItem => ({
  ...deliveredOrder,
  items: [{ ...deliveredOrder.items[0], returns: [{ ...pendingReturn, status }] }, deliveredOrder.items[1]],
});

describe("ordersNeedRefresh", () => {
  it("keeps refreshing while an order is processing or in transit", () => {
    expect(ordersNeedRefresh([openOrder])).toBe(true);
    expect(ordersNeedRefresh([{ ...openOrder, status: "in_transit" }])).toBe(true);
    expect(ordersNeedRefresh([deliveredOrder, { ...openOrder, status: "cancelled" }])).toBe(false);
    expect(ordersNeedRefresh([])).toBe(false);
  });

  it("keeps refreshing a delivered order while one of its returns waits for the store", () => {
    expect(ordersNeedRefresh([withReturn("requested")])).toBe(true);
    expect(ordersNeedRefresh([withReturn("received")])).toBe(true);
    expect(ordersNeedRefresh([withReturn("refunded")])).toBe(false);
    expect(ordersNeedRefresh([withReturn("rejected")])).toBe(false);
  });
});

class Tab extends EventTarget {
  hidden = false;

  setHidden(hidden: boolean) {
    this.hidden = hidden;
    this.dispatchEvent(new Event("visibilitychange"));
  }
}

function delayedOrders() {
  let complete!: (orders: OrderHistoryItem[]) => void;
  const result = new Promise<OrderHistoryItem[]>((resolve) => {
    complete = resolve;
  });
  return { result, complete };
}

describe("live order history", () => {
  let tab: Tab;
  let stop: (() => void) | undefined;
  const update = vi.fn();
  const initialError = vi.fn();
  const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

  function watch(customerId = "buyer") {
    stop = watchOrderHistory(customerId, update, initialError);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    tab = new Tab();
    vi.stubGlobal("document", tab);
    loadOrders.mockReset();
    update.mockClear();
    initialError.mockClear();
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    vi.useRealTimers();
  });

  it("refreshes item delivery and overall status, then stops once all deliveries finish", async () => {
    loadOrders
      .mockResolvedValueOnce([openOrder])
      .mockResolvedValueOnce([partialOrder])
      .mockResolvedValueOnce([deliveredOrder]);

    watch();
    await tick();
    expect(loadOrders).toHaveBeenCalledExactlyOnceWith("buyer");
    expect(update).toHaveBeenLastCalledWith([openOrder]);

    await tick(refreshMs - 1);
    expect(loadOrders).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(update).toHaveBeenLastCalledWith([partialOrder]);
    await tick(refreshMs);
    expect(update).toHaveBeenLastCalledWith([deliveredOrder]);

    tab.setHidden(true);
    tab.setHidden(false);
    await tick(refreshMs * 3);
    expect(loadOrders).toHaveBeenCalledTimes(3);
  });

  it.each([
    { description: "empty", orders: [] },
    { description: "cancelled only", orders: [{ ...openOrder, status: "cancelled" }] },
  ] satisfies Array<{ description: string; orders: OrderHistoryItem[] }>)(
    "does not poll an initial list with no open orders ($description)",
    async ({ orders }) => {
      loadOrders.mockResolvedValue(orders);
      watch();

      await tick(refreshMs * 3);
      tab.setHidden(true);
      tab.setHidden(false);
      expect(loadOrders).toHaveBeenCalledTimes(1);
    },
  );

  it("pauses a pending timer while hidden and refreshes immediately on visibility", async () => {
    loadOrders.mockResolvedValue([openOrder]);
    watch();
    await tick(refreshMs / 2);

    tab.setHidden(true);
    await tick(refreshMs * 3);
    expect(loadOrders).toHaveBeenCalledTimes(1);

    tab.setHidden(false);
    expect(loadOrders).toHaveBeenCalledTimes(2);
    await tick(refreshMs - 1);
    expect(loadOrders).toHaveBeenCalledTimes(2);
    await tick(1);
    expect(loadOrders).toHaveBeenCalledTimes(3);
  });

  it("still loads initially while hidden and waits for visibility before polling", async () => {
    tab.setHidden(true);
    loadOrders.mockResolvedValue([openOrder]);
    watch();

    await tick(refreshMs * 3);
    expect(loadOrders).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledExactlyOnceWith([openOrder]);
    tab.setHidden(false);
    expect(loadOrders).toHaveBeenCalledTimes(2);
  });

  it("allows only one request at a time, even if the tab becomes visible during a request", async () => {
    const slowPoll = delayedOrders();
    loadOrders
      .mockResolvedValueOnce([{ ...openOrder, status: "in_transit" }])
      .mockReturnValueOnce(slowPoll.result)
      .mockResolvedValueOnce([deliveredOrder]);
    watch();
    await tick(refreshMs);

    tab.setHidden(true);
    tab.setHidden(false);
    await tick(refreshMs * 3);
    expect(loadOrders).toHaveBeenCalledTimes(2);

    slowPoll.complete([partialOrder]);
    await tick();
    expect(update).toHaveBeenLastCalledWith([partialOrder]);
    await tick(refreshMs);
    expect(loadOrders).toHaveBeenCalledTimes(3);
  });

  it("preserves the last orders across a failed refresh and retries while visible", async () => {
    loadOrders
      .mockResolvedValueOnce([openOrder])
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([partialOrder]);
    watch();
    await tick(refreshMs);

    expect(update).toHaveBeenCalledExactlyOnceWith([openOrder]);
    expect(initialError).not.toHaveBeenCalled();
    await tick(refreshMs);
    expect(update).toHaveBeenLastCalledWith([partialOrder]);
  });

  it("shows an initial failure and makes no further requests until a manual retry", async () => {
    const error = new Error("checkout service offline");
    loadOrders.mockRejectedValueOnce(error).mockResolvedValueOnce([openOrder]);
    watch();
    await tick(refreshMs * 3);

    expect(initialError).toHaveBeenCalledExactlyOnceWith(error);
    expect(loadOrders).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();

    stop?.();
    watch();
    await tick();
    expect(update).toHaveBeenCalledExactlyOnceWith([openOrder]);
  });

  it("discards an old account's in-flight result and stops its polling after cleanup", async () => {
    const oldPoll = delayedOrders();
    const newOrder = { ...deliveredOrder, id: "44" };
    loadOrders
      .mockResolvedValueOnce([openOrder])
      .mockReturnValueOnce(oldPoll.result)
      .mockResolvedValueOnce([newOrder]);
    watch();
    await tick(refreshMs);

    stop?.();
    watch("another-buyer");
    await tick();
    oldPoll.complete([partialOrder]);
    tab.setHidden(true);
    tab.setHidden(false);
    await tick(refreshMs * 3);

    expect(loadOrders.mock.calls).toEqual([["buyer"], ["buyer"], ["another-buyer"]]);
    expect(update.mock.calls).toEqual([[[openOrder]], [[newOrder]]]);
  });

  it("cancels a pending refresh on cleanup", async () => {
    loadOrders.mockResolvedValue([openOrder]);
    watch();
    await tick();

    stop?.();
    tab.setHidden(true);
    tab.setHidden(false);
    await tick(refreshMs * 3);
    expect(loadOrders).toHaveBeenCalledTimes(1);
  });

  it("keeps refreshing while a return waits for the store, and stops once it is refunded", async () => {
    loadOrders
      .mockResolvedValueOnce([withReturn("requested")])
      .mockResolvedValueOnce([withReturn("received")])
      .mockResolvedValueOnce([withReturn("refunded")]);
    watch();
    await tick();
    await tick(refreshMs);
    await tick(refreshMs);
    expect(update).toHaveBeenLastCalledWith([withReturn("refunded")]);

    await tick(refreshMs * 3);
    expect(loadOrders).toHaveBeenCalledTimes(3);
  });

  it("starts refreshing again after the page asks for a return on a list that had stopped", async () => {
    loadOrders
      .mockResolvedValueOnce([deliveredOrder])
      .mockResolvedValueOnce([withReturn("requested")])
      .mockResolvedValueOnce([withReturn("refunded")]);
    const watcher = watchOrderHistory("buyer", update, initialError);
    stop = watcher;
    await tick(refreshMs * 3);
    expect(loadOrders).toHaveBeenCalledTimes(1);

    watcher.refresh();
    await tick();
    expect(update).toHaveBeenLastCalledWith([withReturn("requested")]);
    await tick(refreshMs);
    expect(loadOrders).toHaveBeenCalledTimes(3);
    expect(update).toHaveBeenLastCalledWith([withReturn("refunded")]);
  });

  it("loads once more when the page refreshes during a background load", async () => {
    const slowPoll = delayedOrders();
    loadOrders
      .mockResolvedValueOnce([openOrder])
      .mockReturnValueOnce(slowPoll.result)
      .mockResolvedValueOnce([withReturn("requested")]);
    const watcher = watchOrderHistory("buyer", update, initialError);
    stop = watcher;
    await tick(refreshMs);
    expect(loadOrders).toHaveBeenCalledTimes(2);

    watcher.refresh();
    slowPoll.complete([deliveredOrder]);
    await tick();
    expect(loadOrders).toHaveBeenCalledTimes(3);
    expect(update).toHaveBeenLastCalledWith([withReturn("requested")]);
  });

  it("never shows the answer of a poll that was in flight when the page refreshed", async () => {
    // The poll started before the cancel; it still answers with the order as cancellable.
    const slowPoll = delayedOrders();
    const cancelled = { ...openOrder, status: "cancelled" as const, cancellable: false };
    loadOrders
      .mockResolvedValueOnce([openOrder])
      .mockReturnValueOnce(slowPoll.result)
      .mockResolvedValueOnce([cancelled]);
    const watcher = watchOrderHistory("buyer", update, initialError);
    stop = watcher;
    await tick(refreshMs);
    expect(loadOrders).toHaveBeenCalledTimes(2);
    update.mockClear();

    watcher.refresh();
    // One request at a time: the follow-up waits for the old poll.
    expect(loadOrders).toHaveBeenCalledTimes(2);
    slowPoll.complete([openOrder]);
    await tick();
    expect(loadOrders).toHaveBeenCalledTimes(3);
    expect(update).not.toHaveBeenCalledWith([openOrder]);
    expect(update).toHaveBeenCalledExactlyOnceWith([cancelled]);
  });

  it("treats the follow-up of a dropped first load as the first load", async () => {
    const slowFirst = delayedOrders();
    const error = new Error("offline");
    loadOrders.mockReturnValueOnce(slowFirst.result).mockRejectedValueOnce(error);
    const watcher = watchOrderHistory("buyer", update, initialError);
    stop = watcher;
    await tick();
    watcher.refresh();
    slowFirst.complete([openOrder]);
    await tick();
    expect(update).not.toHaveBeenCalled();
    expect(initialError).toHaveBeenCalledExactlyOnceWith(error);
  });

  it("runs the follow-up load even when the tab was hidden meanwhile", async () => {
    const slowPoll = delayedOrders();
    loadOrders
      .mockResolvedValueOnce([openOrder])
      .mockReturnValueOnce(slowPoll.result)
      .mockResolvedValueOnce([deliveredOrder]);
    const watcher = watchOrderHistory("buyer", update, initialError);
    stop = watcher;
    await tick(refreshMs);
    watcher.refresh();
    tab.hidden = true;
    slowPoll.complete([openOrder]);
    await tick();
    expect(loadOrders).toHaveBeenCalledTimes(3);
    expect(update).toHaveBeenLastCalledWith([deliveredOrder]);
  });

  it("loads at once when the page refreshes a stopped list in a hidden tab", async () => {
    loadOrders.mockResolvedValueOnce([deliveredOrder]).mockResolvedValueOnce([withReturn("requested")]);
    const watcher = watchOrderHistory("buyer", update, initialError);
    stop = watcher;
    await tick(refreshMs * 3);
    expect(loadOrders).toHaveBeenCalledTimes(1);

    tab.hidden = true;
    watcher.refresh();
    await tick();
    expect(loadOrders).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenLastCalledWith([withReturn("requested")]);
  });

  it("tries a failed refresh of a stopped list again after 10 seconds, then stops", async () => {
    loadOrders
      .mockResolvedValueOnce([deliveredOrder])
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([withReturn("refunded")]);
    const watcher = watchOrderHistory("buyer", update, initialError);
    stop = watcher;
    await tick(refreshMs * 3);

    watcher.refresh();
    await tick();
    expect(loadOrders).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledExactlyOnceWith([deliveredOrder]);

    await tick(refreshMs - 1);
    expect(loadOrders).toHaveBeenCalledTimes(2);
    await tick(1);
    expect(loadOrders).toHaveBeenCalledTimes(3);
    expect(update).toHaveBeenLastCalledWith([withReturn("refunded")]);

    // Nothing on the new list can change: it stops again.
    await tick(refreshMs * 3);
    expect(loadOrders).toHaveBeenCalledTimes(3);
    expect(initialError).not.toHaveBeenCalled();
  });

  it("loads again as soon as the tab is visible after a refresh failed while hidden", async () => {
    loadOrders
      .mockResolvedValueOnce([deliveredOrder])
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([withReturn("requested")]);
    const watcher = watchOrderHistory("buyer", update, initialError);
    stop = watcher;
    await tick(refreshMs * 3);

    tab.hidden = true;
    watcher.refresh();
    await tick(refreshMs * 3);
    expect(loadOrders).toHaveBeenCalledTimes(2);

    tab.setHidden(false);
    await tick();
    expect(loadOrders).toHaveBeenCalledTimes(3);
    expect(update).toHaveBeenLastCalledWith([withReturn("requested")]);
    expect(initialError).not.toHaveBeenCalled();
  });

  it("coalesces an immediate setup and cleanup before the initial request starts", async () => {
    loadOrders.mockResolvedValue([]);
    watch();
    stop?.();
    watch();

    await tick();
    expect(loadOrders).toHaveBeenCalledExactlyOnceWith("buyer");
  });
});
