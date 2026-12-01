import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONNECT_TIMEOUT_MS,
  type LiveChannelOptions,
  type LiveMode,
  openLiveChannel,
  POLL_MS,
  RECONNECT_DELAYS_MS,
} from "./liveChannel";

/** A hand-driven EventSource. */
class FakeSource {
  closed = false;
  private listeners = new Map<string, ((event: { data?: unknown }) => void)[]>();
  constructor(readonly url: string) {}
  addEventListener(type: string, listener: (event: { data?: unknown }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data?: unknown) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data: data === undefined ? undefined : JSON.stringify(data) });
    }
  }
}

class Fatal extends Error {}

function setUp(overrides: Partial<LiveChannelOptions> = {}) {
  const sources: FakeSource[] = [];
  const modes: LiveMode[] = [];
  const received: [string, unknown][] = [];
  let tickets = 0;
  const options = {
    ticket: vi.fn(() => Promise.resolve(`ticket-${++tickets}`)),
    url: (ticket: string) => `/stream?ticket=${ticket}`,
    events: ["status", "message"],
    onEvent: (type: string, data: unknown) => void received.push([type, data]),
    load: vi.fn(() => Promise.resolve()),
    isFatal: (error: unknown) => error instanceof Fatal,
    onFatal: vi.fn(),
    onMode: (mode: LiveMode) => void modes.push(mode),
    open: (url: string) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    },
    ...overrides,
  };
  const channel = openLiveChannel(options);
  return {
    ...options,
    load: options.load as ReturnType<typeof vi.fn<() => Promise<void>>>,
    channel,
    sources,
    modes,
    received,
    latest: () => sources.at(-1)!,
  };
}

const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

describe("the live channel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("polls every 5 seconds and waits 5, 10, then 30 seconds before streaming again", () => {
    expect(POLL_MS).toBe(5000);
    expect(RECONNECT_DELAYS_MS).toEqual([5000, 10000, 30000]);
  });

  describe("while the stream works", () => {
    it("opens it with a ticket and loads only after the first event", async () => {
      const t = setUp();
      await wait();
      expect(t.latest().url).toBe("/stream?ticket=ticket-1");
      expect(t.load).not.toHaveBeenCalled();

      t.latest().emit("status", { n: 1 });
      await wait();

      expect(t.load).toHaveBeenCalledTimes(1);
      expect(t.modes).toEqual(["live"]);
      expect(t.received).toEqual([["status", { n: 1 }]]);
    });

    it("passes on later events without loading again", async () => {
      const t = setUp();
      await wait();
      t.latest().emit("status", 1);
      t.latest().emit("message", 2);
      t.latest().emit("status", 3);
      await wait(60_000);

      expect(t.load).toHaveBeenCalledTimes(1);
      expect(t.received).toHaveLength(3);
    });

    it("repeats the first load until it succeeds", async () => {
      const load = vi
        .fn<() => Promise<void>>()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue();
      const t = setUp({ load });
      await wait();
      t.latest().emit("status", 1);
      await wait(POLL_MS);
      await wait(POLL_MS * 3);

      expect(load).toHaveBeenCalledTimes(2);
    });

    it("ignores an event that is not JSON", async () => {
      const t = setUp({ events: ["raw"] });
      await wait();
      t.latest().emit("raw");

      expect(t.received).toEqual([]);
      expect(t.modes).toEqual([]);
    });
  });

  describe("when the stream drops", () => {
    async function dropped() {
      const t = setUp();
      await wait();
      t.latest().emit("status", 1);
      await wait();
      t.load.mockClear();
      t.latest().emit("error");
      await wait();
      return t;
    }

    it("closes it, so the browser cannot retry the old ticket", async () => {
      const t = await dropped();

      expect(t.sources[0].closed).toBe(true);
      expect(t.modes).toEqual(["live", "polling"]);
    });

    it("loads at once and then every 5 seconds", async () => {
      const t = await dropped();
      expect(t.load).toHaveBeenCalledTimes(1);

      await wait(POLL_MS - 1);
      expect(t.load).toHaveBeenCalledTimes(1);
      await wait(1);
      expect(t.load).toHaveBeenCalledTimes(2);
    });

    it("connects again with a new ticket after 5 seconds", async () => {
      const t = await dropped();

      await wait(RECONNECT_DELAYS_MS[0]);

      expect(t.sources).toHaveLength(2);
      expect(t.latest().url).toBe("/stream?ticket=ticket-2");
    });

    it("stops polling once the new stream sends something, after one fresh load", async () => {
      const t = await dropped();
      await wait(RECONNECT_DELAYS_MS[0]);
      t.load.mockClear();

      t.latest().emit("status", 2);
      await wait(60_000);

      expect(t.modes).toEqual(["live", "polling", "live"]);
      expect(t.load).toHaveBeenCalledTimes(1);
    });

    it("keeps polling and backs off while it cannot reconnect", async () => {
      const t = await dropped();

      for (const delay of [5000, 10000, 30000, 30000]) {
        const before = t.sources.length;
        await wait(delay - 1);
        expect(t.sources).toHaveLength(before);
        await wait(1);
        expect(t.sources).toHaveLength(before + 1);
        t.latest().emit("error");
        await wait();
      }

      // 75 seconds of polling, one load every 5, plus the first.
      expect(t.load).toHaveBeenCalledTimes(16);
      expect(t.modes).toEqual(["live", "polling"]);
    });

    it("starts the delays again after a connection that worked", async () => {
      const t = await dropped();
      await wait(5000);
      t.latest().emit("error");
      await wait(10000);
      t.latest().emit("status", 1);
      t.latest().emit("error");
      await wait(5000);

      expect(t.sources).toHaveLength(4);
    });

    it("ignores anything the old stream says later", async () => {
      const t = await dropped();
      const received = t.received.length;

      t.sources[0].emit("status", 9);
      t.sources[0].emit("error");
      await wait(RECONNECT_DELAYS_MS[0]);

      expect(t.received).toHaveLength(received);
      expect(t.sources).toHaveLength(2);
    });
  });

  describe("when the stream never starts", () => {
    it("polls when no ticket can be fetched, and tries again", async () => {
      const ticket = vi
        .fn<() => Promise<string>>()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue("ticket");
      const t = setUp({ ticket });
      await wait();

      expect(t.modes).toEqual(["polling"]);
      expect(t.load).toHaveBeenCalledTimes(1);
      await wait(RECONNECT_DELAYS_MS[0]);
      expect(t.sources).toHaveLength(1);
    });

    it("gives up on a silent stream and polls", async () => {
      const t = setUp();
      await wait(CONNECT_TIMEOUT_MS);

      expect(t.sources[0].closed).toBe(true);
      expect(t.modes).toEqual(["polling"]);
    });

    it("polls when EventSource cannot be created", async () => {
      const t = setUp({
        open: () => {
          throw new Error("not supported");
        },
      });
      await wait(POLL_MS);

      expect(t.modes).toEqual(["polling"]);
      expect(t.load).toHaveBeenCalledTimes(2);
    });
  });

  describe("on a failure that cannot be fixed", () => {
    it("stops when the ticket is refused", async () => {
      const gone = new Fatal();
      const t = setUp({ ticket: () => Promise.reject(gone) });
      await wait(60_000);

      expect(t.onFatal).toHaveBeenCalledExactlyOnceWith(gone);
      expect(t.load).not.toHaveBeenCalled();
      expect(t.sources).toHaveLength(0);
    });

    it("stops when a load finds the request gone", async () => {
      const t = setUp({ load: vi.fn(() => Promise.reject(new Fatal())) });
      await wait();
      t.latest().emit("status", 1);
      await wait(60_000);

      expect(t.onFatal).toHaveBeenCalledTimes(1);
      expect(t.latest().closed).toBe(true);
      expect(t.sources).toHaveLength(1);
    });
  });

  describe("closing", () => {
    it("opens nothing when closed while the ticket is on its way", async () => {
      const t = setUp();
      t.channel.close();
      await wait(60_000);

      expect(t.sources).toHaveLength(0);
      expect(t.load).not.toHaveBeenCalled();
    });

    it("closes the stream and stops every timer", async () => {
      const t = setUp();
      await wait();
      t.latest().emit("status", 1);
      t.latest().emit("error");
      await wait();
      t.load.mockClear();

      t.channel.close();
      await wait(120_000);

      expect(t.sources).toHaveLength(1);
      expect(t.load).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("ignores events and load failures after it", async () => {
      let fail: (error: Error) => void = () => undefined;
      const t = setUp({
        load: () => new Promise<void>((_resolve, reject) => (fail = reject)),
      });
      await wait();
      t.latest().emit("status", 1);
      t.channel.close();
      t.latest().emit("status", 2);
      fail(new Fatal());
      await wait();

      expect(t.received).toHaveLength(1);
      expect(t.onFatal).not.toHaveBeenCalled();
    });
  });
});
