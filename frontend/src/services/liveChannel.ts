/**
 * SCRUM-47 and SCRUM-49. Keeps a screen up to date: a Server-Sent Events stream when it works,
 * and a load every 5 seconds while it does not. No React and no browser globals of its own, so
 * tests drive it with a fake EventSource and fake timers.
 */
export const POLL_MS = 5_000;
/** Waits before each new attempt to stream. The last one repeats. */
export const RECONNECT_DELAYS_MS = [5_000, 10_000, 30_000] as const;
/** A stream that has sent nothing for this long after opening is given up on. */
export const CONNECT_TIMEOUT_MS = 10_000;

export type LiveMode = "connecting" | "live" | "polling";

/** The part of EventSource used here. */
export interface EventSourceLike {
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
  close(): void;
}

export interface LiveChannelOptions {
  /** A fresh ticket for every connection: one lives only 60 seconds. */
  ticket: () => Promise<string>;
  url: (ticket: string) => string;
  /** The event names to listen for. */
  events: readonly string[];
  onEvent: (type: string, data: unknown) => void;
  /** Loads the current state. Must be safe to repeat and to overlap with events. */
  load: () => Promise<void>;
  /** True for a failure that trying again cannot fix, such as a request that is gone. */
  isFatal: (error: unknown) => boolean;
  /** Called once; the channel has closed. */
  onFatal: (error: unknown) => void;
  onMode?: (mode: LiveMode) => void;
  open?: (url: string) => EventSourceLike;
}

export function openLiveChannel(options: LiveChannelOptions): { close: () => void } {
  const open = options.open ?? ((url: string) => new EventSource(url) as EventSourceLike);
  let closed = false;
  let source: EventSourceLike | null = null;
  /** Rises with every connection, so a late callback of an earlier one is ignored. */
  let connection = 0;
  /** Rises with every new round of loading, so an earlier round stops repeating. */
  let round = 0;
  let attempts = 0;
  let mode: LiveMode = "connecting";
  let loadTimer: ReturnType<typeof setTimeout> | undefined;
  let connectTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  const setMode = (next: LiveMode) => {
    if (mode === next) return;
    mode = next;
    options.onMode?.(next);
  };

  const drop = () => {
    connection++;
    clearTimeout(connectTimer);
    source?.close();
    source = null;
  };

  const close = () => {
    closed = true;
    round++;
    clearTimeout(loadTimer);
    clearTimeout(retryTimer);
    drop();
  };

  const fatal = (error: unknown) => {
    if (closed) return;
    close();
    options.onFatal(error);
  };

  /**
   * Loads now. While polling it repeats every 5 seconds; while the stream is live it repeats only
   * until one load succeeds.
   */
  const startLoading = () => {
    const mine = ++round;
    clearTimeout(loadTimer);
    const run = async () => {
      let loaded = true;
      try {
        await options.load();
      } catch (error) {
        if (closed || mine !== round) return;
        if (options.isFatal(error)) return fatal(error);
        loaded = false;
      }
      if (closed || mine !== round) return;
      if (mode === "polling" || !loaded) loadTimer = setTimeout(() => void run(), POLL_MS);
    };
    void run();
  };

  /** The stream is not working: poll, and try to stream again later. */
  const fall = () => {
    if (closed) return;
    drop();
    if (mode !== "polling") {
      setMode("polling");
      startLoading();
    }
    const delay = RECONNECT_DELAYS_MS[Math.min(attempts, RECONNECT_DELAYS_MS.length - 1)];
    attempts++;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => void connect(), delay);
  };

  const connect = async () => {
    const mine = ++connection;
    let ticket: string;
    try {
      ticket = await options.ticket();
    } catch (error) {
      if (closed || mine !== connection) return;
      return options.isFatal(error) ? fatal(error) : fall();
    }
    if (closed || mine !== connection) return;

    let heard = false;
    let opened: EventSourceLike;
    try {
      opened = open(options.url(ticket));
    } catch {
      return fall();
    }
    source = opened;
    connectTimer = setTimeout(fall, CONNECT_TIMEOUT_MS);

    for (const type of options.events) {
      opened.addEventListener(type, (event) => {
        if (closed || mine !== connection) return;
        let data: unknown;
        try {
          data = JSON.parse(String(event.data));
        } catch {
          return;
        }
        const first = !heard;
        heard = true;
        options.onEvent(type, data);
        if (!first) return;
        clearTimeout(connectTimer);
        clearTimeout(retryTimer);
        attempts = 0;
        setMode("live");
        // Earlier events are not sent again, so load only now that none can be missed.
        startLoading();
      });
    }
    // EventSource would retry the same address, whose ticket soon expires: close it and
    // connect again with a new one. The server's own "error" event ends up here too.
    opened.addEventListener("error", () => {
      if (!closed && mine === connection) fall();
    });
  };

  void connect();
  return { close };
}
