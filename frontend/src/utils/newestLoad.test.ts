import { describe, expect, it, vi } from "vitest";
import { createNewestLoader } from "./newestLoad";

/** A promise the test resolves or rejects by hand, to make answers arrive in any order. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, failed) => {
    resolve = done;
    reject = failed;
  });
  return { promise, resolve, reject };
}

/** SCRUM-46. The Refund requests page keeps only the newest list. */
describe("createNewestLoader", () => {
  const signedIn = () => Promise.resolve(true);

  it("ends with the newer list when an older load answers last", async () => {
    const loader = createNewestLoader(signedIn);
    const older = deferred<string[]>();
    const newer = deferred<string[]>();
    let shown: string[] = [];
    const show = (rows: string[]) => {
      shown = rows;
    };

    const first = loader.load(() => older.promise, { quiet: true, show, fail: vi.fn() });
    const second = loader.load(() => newer.promise, { quiet: true, show, fail: vi.fn() });
    newer.resolve(["RET-1", "RET-2"]);
    await second;
    older.resolve(["RET-1"]);
    await first;

    expect(shown).toEqual(["RET-1", "RET-2"]);
  });

  it("never shows the error of an older load", async () => {
    const loader = createNewestLoader(signedIn);
    const older = deferred<string[]>();
    const fail = vi.fn();
    const show = vi.fn();

    const first = loader.load(() => older.promise, { quiet: false, show, fail });
    const second = loader.load(() => Promise.resolve(["RET-1"]), { quiet: false, show, fail });
    await second;
    older.reject(new Error("Network down"));
    await first;

    expect(show).toHaveBeenCalledExactlyOnceWith(["RET-1"]);
    expect(fail).not.toHaveBeenCalled();
  });

  it("drops an answer that arrives after the account changed", async () => {
    let account = "sales-1";
    const loader = createNewestLoader(() => Promise.resolve(account === "sales-1"));
    const answer = deferred<string[]>();
    const show = vi.fn();
    const fail = vi.fn();

    const pending = loader.load(() => answer.promise, { quiet: false, show, fail });
    account = "sales-2";
    answer.resolve(["RET-1"]);
    await pending;

    expect(show).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
  });

  it("shows a full load's error, but never a quiet load's", async () => {
    const loader = createNewestLoader(signedIn);
    const fail = vi.fn();
    await loader.load(() => Promise.reject(new Error("quiet")), { quiet: true, show: vi.fn(), fail });
    expect(fail).not.toHaveBeenCalled();
    await loader.load(() => Promise.reject(new Error("full")), { quiet: false, show: vi.fn(), fail });
    expect(fail).toHaveBeenCalledExactlyOnceWith(new Error("full"));
  });

  it("starts no quiet reload while the first load still shows the skeleton", async () => {
    const loader = createNewestLoader(signedIn);
    const first = deferred<string[]>();
    const show = vi.fn();
    const quietFetch = vi.fn(() => Promise.resolve(["quiet"]));

    const pending = loader.load(() => first.promise, { quiet: false, show, fail: vi.fn() });
    await loader.load(quietFetch, { quiet: true, show, fail: vi.fn() });
    expect(quietFetch).not.toHaveBeenCalled();

    first.resolve(["first"]);
    await pending;
    expect(show).toHaveBeenCalledExactlyOnceWith(["first"]);

    // Once the list is on screen, quiet reloads run again.
    await loader.load(quietFetch, { quiet: true, show, fail: vi.fn() });
    expect(quietFetch).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenLastCalledWith(["quiet"]);
  });

  it("drops loads still in flight when cancelled", async () => {
    const loader = createNewestLoader(signedIn);
    const answer = deferred<string[]>();
    const show = vi.fn();

    const pending = loader.load(() => answer.promise, { quiet: true, show, fail: vi.fn() });
    loader.cancel();
    answer.resolve(["RET-1"]);
    await pending;

    expect(show).not.toHaveBeenCalled();
  });
});
