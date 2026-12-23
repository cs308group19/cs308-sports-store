const REFRESH_MS = 10_000;

/** What `watchList` returns: call it to stop watching; `refresh()` loads again now. */
export type ListWatcher = (() => void) & { refresh: () => void };

/**
 * Loads a customer list once, then refreshes it every 10 seconds while `keepRefreshing` says
 * something on it can still change, and only while the tab is visible. My orders and My returns
 * both use it, so the customer never has to reload the page to see a new status.
 *
 * - `refresh()` is for the page's own actions (a cancel, a return request): it loads at once, even
 *   in a hidden tab, and starts refreshing again if the new list needs it. One request runs at a
 *   time: a load that was already running when `refresh()` was called started before the action,
 *   so its answer is old and is dropped, and a new load starts as soon as it settles.
 * - Until a fresh answer arrives after `refresh()`, the reload is owed: if it fails, the list keeps
 *   trying every 10 seconds while the tab is visible, and at once when it becomes visible again,
 *   even on a list that had stopped refreshing.
 * - A failed background load keeps the last list on screen; only a failed first load is shown.
 * - Calling the returned function clears the timer and the visibility listener.
 */
export function watchList<T>({
  load: fetchList,
  keepRefreshing,
  update,
  showInitialError,
}: {
  load: () => Promise<T[]>;
  keepRefreshing: (list: T[]) => boolean;
  update: (list: T[]) => void;
  showInitialError: (error: unknown) => void;
}): ListWatcher {
  let active = true;
  let refreshing = false;
  let listening = false;
  /** refresh() was called and no fresh answer has arrived since: a failed load must be tried again. */
  let owed = false;
  /** The load in flight. refresh() marks it `stale`: its answer is dropped and a new load follows. */
  let running: { initial: boolean; stale: boolean } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function onVisibilityChange() {
    clearTimeout(timer);
    if (!document.hidden) void load();
  }

  /** Listen to the tab's visibility only while the list can still change. */
  function listenToVisibility(on: boolean) {
    if (on && !listening) document.addEventListener("visibilitychange", onVisibilityChange);
    if (!on && listening) document.removeEventListener("visibilitychange", onVisibilityChange);
    listening = on;
  }

  async function load(initial = false, evenIfHidden = false) {
    if (!active || running || (!initial && !evenIfHidden && document.hidden)) return;
    clearTimeout(timer);
    const current = { initial, stale: false };
    running = current;
    try {
      const list = await fetchList();
      // A stale answer started before the page's own action: it must not bring old data back.
      if (!active || current.stale) return;
      owed = false;
      refreshing = keepRefreshing(list);
      listenToVisibility(refreshing);
      update(list);
    } catch (error) {
      // Keep the last successful list on screen if a background request fails.
      if (active && initial && !current.stale) showInitialError(error);
      // The page's own reload failed: keep trying (the timer below, or when the tab shows again),
      // even if the list had stopped refreshing, until one load works.
      if (active && !initial && owed) {
        refreshing = true;
        listenToVisibility(true);
      }
    } finally {
      running = null;
      if (active && current.stale) {
        // The follow-up load runs even in a hidden tab, since the old answer was dropped. If the
        // dropped load was the first one, this one counts as the first for showInitialError.
        void load(current.initial, true);
      } else if (active && refreshing && !document.hidden) {
        // The next timer starts after this request settles, including on a slow or failing network.
        timer = setTimeout(() => void load(), REFRESH_MS);
      }
    }
  }

  // StrictMode can immediately clean up the first effect before the page settles.
  queueMicrotask(() => void load(true));

  const stop = () => {
    active = false;
    clearTimeout(timer);
    listenToVisibility(false);
  };
  return Object.assign(stop, {
    refresh() {
      owed = true;
      if (running) running.stale = true;
      else void load(false, true);
    },
  });
}
