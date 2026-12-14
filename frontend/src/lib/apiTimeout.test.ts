import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./supabase", () => ({
  supabase: { auth: { getSession: () => Promise.resolve({ data: { session: null } }) } },
}));

import {
  ApiError,
  FILE_TIMEOUT_MS,
  OFFLINE_MESSAGE,
  REQUEST_TIMEOUT_MS,
  TIMEOUT_MESSAGE,
  apiFetch,
  apiFetchFile,
} from "./api";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A server that never answers: the request only ends when its signal aborts. */
const silentServer = () =>
  vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      }),
  );

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("apiFetch", () => {
  it("returns the answer", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ ok: true })));
    await expect(apiFetch("/x")).resolves.toEqual({ ok: true });
  });

  it("gives up on a server that never answers, with a message a visitor can read", async () => {
    vi.stubGlobal("fetch", silentServer());
    const result = apiFetch("/x").catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    const error = (await result) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(0);
    expect(error.message).toBe(TIMEOUT_MESSAGE);
  });

  it("waits no longer than the page asks", async () => {
    vi.stubGlobal("fetch", silentServer());
    const result = apiFetch("/x", { timeoutMs: 2_000 }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(((await result) as ApiError).message).toBe(TIMEOUT_MESSAGE);
  });

  it("does not time out an answer that arrives in time", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ n: 1 })));
    const result = apiFetch("/x");
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 2);
    await expect(result).resolves.toEqual({ n: 1 });
  });

  it("says the server cannot be reached when the network is down", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(apiFetch("/x")).rejects.toMatchObject({ status: 0, message: OFFLINE_MESSAGE });
  });

  it("passes on the message of an error answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(json({ message: "Only 2 left in stock." }, 400)),
    );
    await expect(apiFetch("/x")).rejects.toMatchObject({
      status: 400,
      message: "Only 2 left in stock.",
    });
  });

  it("stays clear of an HTML error page from a proxy", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("<html>502</html>", { status: 502 })),
    );
    await expect(apiFetch("/x")).rejects.toMatchObject({
      status: 502,
      message: "Request failed (502)",
    });
  });
});

describe("apiFetchFile", () => {
  it("gives a file longer than an ordinary request", async () => {
    expect(FILE_TIMEOUT_MS).toBeGreaterThan(REQUEST_TIMEOUT_MS);
    vi.stubGlobal("fetch", silentServer());
    const result = apiFetchFile("/f").catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 1);
    let settled = false;
    void result.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(FILE_TIMEOUT_MS);
    expect(((await result) as ApiError).message).toBe(TIMEOUT_MESSAGE);
  });
});
