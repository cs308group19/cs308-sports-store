/**
 * SCRUM-46. Several loads of the same list can be in flight together (a quiet reload every 10
 * seconds, an email check 2 seconds after an action, a reload after each action), and their
 * answers can arrive in any order. This keeps only the newest load's answer, and only while the
 * same account is still signed in, so an older answer never overwrites a newer list. Failures
 * follow the same rule: an old failed load never shows its error.
 *
 * The same idea as `loadVersion` in pages/product-manager/Deliveries.tsx, without React, so it
 * can be tested on its own.
 */
export interface NewestLoader {
  /**
   * Starts a load. `show` gets the answer and `fail` the error, each only if this is still the
   * newest load and the account has not changed. A quiet load is skipped while a full load still
   * shows the skeleton, and its failure is never shown (the rows on screen stay as they are).
   */
  load<T>(
    fetch: () => Promise<T>,
    handlers: { quiet: boolean; show: (value: T) => void; fail: (error: unknown) => void },
  ): Promise<void>;
  /** Drops every load still in flight, for example when the page closes. */
  cancel(): void;
}

export function createNewestLoader(isCurrentAccount: () => Promise<boolean>): NewestLoader {
  let newest = 0;
  /** True while a full (not quiet) load shows the skeleton. */
  let skeleton = false;

  return {
    async load(fetch, { quiet, show, fail }) {
      if (quiet && skeleton) return;
      const version = ++newest;
      if (!quiet) skeleton = true;
      try {
        const value = await fetch();
        if (!(await isCurrentAccount()) || version !== newest) return;
        skeleton = false;
        show(value);
      } catch (error) {
        if (!(await isCurrentAccount()) || version !== newest) return;
        skeleton = false;
        if (!quiet) fail(error);
      }
    },
    cancel() {
      newest += 1;
    },
  };
}
