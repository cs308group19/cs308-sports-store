import { describe, expect, it } from "vitest";
import {
  createTokenStore,
  MAX_SUPPORT_TOKENS,
  parseTokens,
  SUPPORT_TOKENS_KEY,
} from "./supportTokens";

/** A 43 character token that is easy to tell apart. */
const token = (n: number) => `${"a".repeat(40)}${String(n).padStart(3, "0")}`;

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

describe("support tokens", () => {
  it("are kept under rally.support.tokens, newest first", () => {
    const storage = memoryStorage();
    const store = createTokenStore(() => storage);

    store.add(token(1));
    store.add(token(2));

    expect(SUPPORT_TOKENS_KEY).toBe("rally.support.tokens");
    expect(JSON.parse(storage.values.get(SUPPORT_TOKENS_KEY)!)).toEqual([token(2), token(1)]);
    expect(store.all()).toEqual([token(2), token(1)]);
  });

  it("survive a reload", () => {
    const storage = memoryStorage();
    createTokenStore(() => storage).add(token(1));

    expect(createTokenStore(() => storage).all()).toEqual([token(1)]);
  });

  it("are kept once each", () => {
    const storage = memoryStorage();
    const store = createTokenStore(() => storage);

    store.add(token(1));
    store.add(token(2));
    store.add(token(1));

    expect(store.all()).toEqual([token(1), token(2)]);
  });

  it(`are at most ${MAX_SUPPORT_TOKENS}: the oldest goes first`, () => {
    const store = createTokenStore(() => storage);
    const storage = memoryStorage();

    for (let n = 1; n <= MAX_SUPPORT_TOKENS + 3; n++) store.add(token(n));

    expect(MAX_SUPPORT_TOKENS).toBe(20);
    expect(store.all()).toHaveLength(20);
    expect(store.all()[0]).toBe(token(23));
    expect(store.all().at(-1)).toBe(token(4));
  });

  it("include what another tab added", () => {
    const storage = memoryStorage();
    const mine = createTokenStore(() => storage);
    mine.add(token(1));

    createTokenStore(() => storage).add(token(2));

    expect(mine.all()).toEqual([token(2), token(1)]);
  });

  it.each([
    ["nothing", null],
    ["not JSON", "{"],
    ["not a list", '{"a":1}'],
    ["numbers", "[1,2]"],
    ["things that cannot be tokens", JSON.stringify(["short", `${token(1)}!`, "a,b"])],
  ])("ignore %s in storage", (_name, raw) => {
    expect(parseTokens(raw)).toEqual([]);
  });

  it("drop only the damaged entries", () => {
    expect(parseTokens(JSON.stringify(["bad", token(5), 7]))).toEqual([token(5)]);
  });

  it("last for the page when storage is blocked", () => {
    const store = createTokenStore(() => {
      throw new Error("SecurityError");
    });

    store.add(token(1));
    store.add(token(2));

    expect(store.all()).toEqual([token(2), token(1)]);
  });

  it("are not lost when storage is full, and are saved with the next one", () => {
    const storage = memoryStorage();
    let full = true;
    const store = createTokenStore(() => ({
      getItem: storage.getItem,
      setItem: (key: string, value: string) => {
        if (full) throw new Error("QuotaExceededError");
        storage.setItem(key, value);
      },
    }));

    store.add(token(1));
    expect(store.all()).toEqual([token(1)]);
    full = false;
    store.add(token(2));

    expect(parseTokens(storage.getItem(SUPPORT_TOKENS_KEY))).toEqual([token(2), token(1)]);
  });
});
