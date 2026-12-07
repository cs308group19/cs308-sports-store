import { describe, expect, it } from "vitest";
import { createCartQueue, nextCartQuantity } from "./cartUpdates";

const line = (quantity: number, stock: number) => ({ quantity, stock });

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("cart quantity controls", () => {
  it("reduces an over-stock line directly to the available quantity", () => {
    expect(nextCartQuantity(line(5, 2), -1)).toBe(2);
    expect(nextCartQuantity(line(5, 2), 1)).toBeNull();
  });

  it("keeps valid increases and decreases and respects cart bounds", () => {
    expect(nextCartQuantity(line(2, 10), 1)).toBe(3);
    expect(nextCartQuantity(line(2, 10), -1)).toBe(1);
    expect(nextCartQuantity(line(1, 10), -1)).toBeNull();
    expect(nextCartQuantity(line(3, 0), -1)).toBeNull();
    expect(nextCartQuantity(line(99, 150), 1)).toBeNull();
  });
});

describe("cart request queue", () => {
  it("applies rapid increments to the last saved quantity", async () => {
    const queue = createCartQueue();
    const first = deferred();
    let quantity = 1;
    const increase = async (wait: Promise<void>) => {
      const next = nextCartQuantity(line(quantity, 10), 1)!;
      await wait;
      quantity = next;
    };
    const saves = [queue.enqueue(() => increase(first.promise)), queue.enqueue(() => increase(Promise.resolve()))];
    first.resolve();
    await Promise.all(saves);
    expect(quantity).toBe(3);
  });

  it("merges only after pending guest writes finish", async () => {
    const queue = createCartQueue();
    const response = deferred();
    const guestItems: string[] = [];
    const add = queue.enqueue(async () => {
      await response.promise;
      guestItems.push("ball");
    });
    const merge = queue.enqueue(async () => guestItems.splice(0));
    response.resolve();
    await add;
    await expect(merge).resolves.toEqual(["ball"]);
    expect(guestItems).toEqual([]);
  });

  it("still permits a retry after a rejected operation", async () => {
    const queue = createCartQueue();
    const failed = queue.enqueue(async () => { throw new Error("request failed"); });
    const retry = queue.enqueue(async () => "updated cart");
    await expect(failed).rejects.toThrow("request failed");
    await expect(retry).resolves.toBe("updated cart");
  });
});
