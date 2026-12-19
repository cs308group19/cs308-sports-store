const REFRESH_MS = 10_000;

/** What `watchList` returns: call it to stop watching; `refresh()` loads again now. */
export type ListWatcher = (() => void) & { refresh: () => void };

/**
 * Loads a customer list once, then refreshes it every 10 seconds while `keepRefreshing` says
 * something on it can still change, and only while the tab is visible. My orders and My returns
 * both use it, so the customer never has to reload the page to see a new status.
 *
 * - `refresh()` is for the page's own actions (a cancel, a return request): it loads at once and
 *   starts refreshing again if the new list needs it.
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
  let inFlight = false;
  let refreshing = false;
  let listening = false;
  /** A refresh() asked while a load was running: load once more after it. */
  let refreshAfterLoad = false;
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

  async function load(initial = false) {
    if (!active || inFlight || (!initial && document.hidden)) return;
    clearTimeout(timer);
    inFlight = true;
    try {
      const list = await fetchList();
      if (!active) return;
      refreshing = keepRefreshing(list);
      listenToVisibility(refreshing);
      update(list);
    } catch (error) {
      // Keep the last successful list on screen if a background request fails.
      if (active && initial) showInitialError(error);
    } finally {
      inFlight = false;
      if (active && refreshAfterLoad) {
        refreshAfterLoad = false;
        void load();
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
      if (inFlight) refreshAfterLoad = true;
      else void load();
    },
  });
}
