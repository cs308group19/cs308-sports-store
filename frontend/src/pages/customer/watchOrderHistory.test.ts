import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchOrderHistory } from "../../services/orderApi";
import type { OrderHistoryItem, OrderHistoryLine } from "../../types/orderHistory";
import { watchOrderHistory } from "./watchOrderHistory";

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

  it("coalesces an immediate setup and cleanup before the initial request starts", async () => {
    loadOrders.mockResolvedValue([]);
    watch();
    stop?.();
    watch();

    await tick();
    expect(loadOrders).toHaveBeenCalledExactlyOnceWith("buyer");
  });
});
