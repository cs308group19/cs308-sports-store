import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** SCRUM-47 and SCRUM-49. Routes, headers, time limits, failures and the session retry. */
const getSession = vi.fn();
const refreshSession = vi.fn();
vi.mock("../lib/supabase", () => ({ supabase: { auth: { getSession, refreshSession } } }));

const api = await import("./supportApi");
const { SupportError } = api;
type Failure = InstanceType<typeof SupportError>;

const TOKEN_A = "a".repeat(43);
const TOKEN_B = "b".repeat(43);

const fetchMock = vi.fn();
let saved: Map<string, string>;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const conversation = { id: 7, status: "waiting" };
const thread = { conversation, messages: [], events: [] };
const posted = { message: { id: 1 }, conversation };
const signedIn = (token = "session-1") =>
  getSession.mockResolvedValue({ data: { session: { access_token: token } } });
const requests = () =>
  fetchMock.mock.calls.map(([url, init]) => ({
    url: url as string,
    method: init.method as string,
    headers: init.headers as Record<string, string>,
    body: init.body === undefined ? undefined : JSON.parse(init.body as string),
  }));
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error("expected a failure");
    },
    (error: unknown) => {
      expect(error).toBeInstanceOf(SupportError);
      return error as Failure;
    },
  );

beforeEach(() => {
  fetchMock.mockReset();
  getSession.mockReset();
  refreshSession.mockReset();
  getSession.mockResolvedValue({ data: { session: null } });
  saved = new Map();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    },
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the customer and guest routes", () => {
  it.each([
    ["list", () => api.listConversations(), "GET", "/api/support/conversations", undefined],
    ["get", () => api.getConversation(7), "GET", "/api/support/conversations/7", undefined],
    [
      "send",
      () => api.sendMessage(7, "hi"),
      "POST",
      "/api/support/conversations/7/messages",
      { message: "hi" },
    ],
    [
      "close",
      () => api.closeConversation(7),
      "POST",
      "/api/support/conversations/7/close",
      undefined,
    ],
    [
      "ticket",
      () => api.conversationTicket(7),
      "POST",
      "/api/support/stream-ticket",
      { conversationId: 7 },
    ],
  ])("%s calls the right address", async (_name, call, method, url, body) => {
    fetchMock.mockResolvedValue(
      json({ ...thread, conversations: [], message: { id: 1 }, ticket: "t" }),
    );

    await call();

    expect(requests()).toEqual([expect.objectContaining({ method, url, body })]);
  });

  it("sends every saved guest token in one header, and no session", async () => {
    saved.set("rally.support.tokens", JSON.stringify([TOKEN_A, TOKEN_B]));
    fetchMock.mockResolvedValue(json({ conversations: [] }));

    await api.listConversations();

    expect(requests()[0].headers).toEqual({ "X-Support-Token": `${TOKEN_A},${TOKEN_B}` });
  });

  it("sends the session of a signed-in customer", async () => {
    signedIn();
    fetchMock.mockResolvedValue(json({ conversations: [] }));

    await api.listConversations();

    expect(requests()[0].headers).toEqual({ Authorization: "Bearer session-1" });
  });

  it("builds a stream address with only the ticket in it", () => {
    saved.set("rally.support.tokens", JSON.stringify([TOKEN_A]));
    expect(api.conversationStreamUrl(7, "a.b+c")).toBe(
      "/api/support/conversations/7/stream?ticket=a.b%2Bc",
    );
  });
});

describe("a new request", () => {
  const input = { message: "help", name: "Gus", email: "gus@example.com" };

  it("saves the guest token", async () => {
    fetchMock.mockResolvedValue(json({ conversation, guestToken: TOKEN_A }, 201));

    await expect(api.createConversation(input)).resolves.toMatchObject({ created: true });

    expect(JSON.parse(saved.get("rally.support.tokens")!)).toEqual([TOKEN_A]);
    expect(requests()[0].body).toEqual(input);
  });

  it("is started with one call when it is new", async () => {
    fetchMock.mockResolvedValue(json({ conversation, guestToken: TOKEN_A }, 201));

    await expect(api.startConversation(input)).resolves.toEqual({ id: 7, alreadyOpen: false });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends the typed text to the open request when the backend returns one (200)", async () => {
    fetchMock.mockResolvedValueOnce(json({ conversation }, 200));
    fetchMock.mockResolvedValueOnce(json(posted, 201));

    await expect(api.startConversation(input)).resolves.toEqual({ id: 7, alreadyOpen: true });

    expect(requests()[1]).toMatchObject({
      method: "POST",
      url: "/api/support/conversations/7/messages",
      body: { message: "help" },
    });
  });

  it("says which request is open when the text could not be added to it", async () => {
    fetchMock.mockResolvedValueOnce(json({ conversation }, 200));
    fetchMock.mockResolvedValueOnce(json({ message: "Too many messages. Wait." }, 429));

    const result = await api.startConversation(input);

    expect(result).toMatchObject({ id: 7, alreadyOpen: true });
    expect(result.unsent).toMatchObject({ kind: "busy", message: "Too many messages. Wait." });
  });
});

describe("an emailed link (SCRUM-116)", () => {
  it("is exchanged for a token that is saved", async () => {
    fetchMock.mockResolvedValue(json({ guestToken: TOKEN_A }));

    await api.openRequestLink(7, "signed");

    expect(requests()).toEqual([
      expect.objectContaining({
        method: "POST",
        url: "/api/support/conversations/7/link",
        body: { token: "signed" },
      }),
    ]);
    expect(JSON.parse(saved.get("rally.support.tokens")!)).toEqual([TOKEN_A]);
  });

  it("saves nothing when this browser can already open the request", async () => {
    fetchMock.mockResolvedValue(json({ guestToken: null }));

    await api.openRequestLink(7, "signed");

    expect(saved.has("rally.support.tokens")).toBe(false);
  });

  it("is sent once when asked twice at the same time, and again later", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json({ guestToken: null })));

    await Promise.all([api.openRequestLink(7, "signed"), api.openRequestLink(7, "signed")]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await api.openRequestLink(7, "signed");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    [404, { message: "Support request not found." }, "not-found"],
    [410, { message: "This link has expired." }, "gone"],
    [429, { message: "Too many attempts." }, "busy"],
    [200, {}, "server"],
  ])("reports %i %j as %s", async (status, body, kind) => {
    fetchMock.mockResolvedValue(json(body, status));

    await expect(failure(api.openRequestLink(7, "signed"))).resolves.toMatchObject({ kind });
  });

  it("uses the server's words when it has stopped working", async () => {
    fetchMock.mockResolvedValue(json({ message: "This link has expired." }, 410));

    await expect(failure(api.openRequestLink(7, "x"))).resolves.toMatchObject({
      message: "This link has expired.",
    });
  });
});

describe("linking on sign-in (SCRUM-116)", () => {
  it("sends the session and every saved token", async () => {
    signedIn();
    saved.set("rally.support.tokens", JSON.stringify([TOKEN_A, TOKEN_B]));
    fetchMock.mockResolvedValue(json({ linked: 2 }));

    await expect(api.linkGuestRequests()).resolves.toBe(2);

    expect(requests()[0]).toMatchObject({
      method: "POST",
      url: "/api/me/support/link",
      headers: {
        Authorization: "Bearer session-1",
        "X-Support-Token": `${TOKEN_A},${TOKEN_B}`,
      },
    });
  });

  it("asks nothing when the browser has no tokens", async () => {
    signedIn();

    await expect(api.linkGuestRequests()).resolves.toBe(0);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("change notices", () => {
  it.each([
    ["a new request", () => api.createConversation({ message: "x" }), { conversation }],
    ["a message", () => api.sendMessage(7, "x"), posted],
    ["closing", () => api.closeConversation(7), thread],
    ["a link", () => api.openRequestLink(7, "s"), { guestToken: null }],
  ])("follow %s", async (_name, act, body) => {
    // A new Response each time: a body can be read only once.
    fetchMock.mockImplementation(() => Promise.resolve(json(body)));
    const listener = vi.fn();
    const stop = api.onSupportChange(listener);

    await act();
    stop();
    await act();

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["reading", () => api.getConversation(7), thread, 200],
    ["a refused message", () => api.sendMessage(7, "x"), {}, 409],
  ])("do not follow %s", async (_name, act, body, status) => {
    fetchMock.mockResolvedValue(json(body, status));
    const listener = vi.fn();
    const stop = api.onSupportChange(listener);

    await act().catch(() => undefined);
    stop();

    expect(listener).not.toHaveBeenCalled();
  });
});

describe("the history (SCRUM-116)", () => {
  it("is asked with the agent's session and the query", async () => {
    signedIn();
    fetchMock.mockResolvedValue(json({ conversations: [], total: 0, page: 2, pageSize: 25 }));

    await api.fetchHistory("status=closed&page=2");

    expect(requests()[0].url).toBe("/api/staff/support/conversations?status=closed&page=2");
    expect(requests()[0].headers.Authorization).toBe("Bearer session-1");
  });

  it("lists the agents", async () => {
    signedIn();
    fetchMock.mockResolvedValue(json([{ id: "a", name: "Alex" }]));

    await expect(api.fetchSupportAgents()).resolves.toEqual([{ id: "a", name: "Alex" }]);
    expect(requests()[0].url).toBe("/api/staff/support/agents");
  });

  it.each([
    [403, {}, "forbidden"],
    [200, {}, "server"],
  ])("reports %i %j for the agents as %s", async (status, body, kind) => {
    fetchMock.mockResolvedValue(json(body, status));

    await expect(failure(api.fetchSupportAgents())).resolves.toMatchObject({ kind });
  });
});

describe("failures", () => {
  it.each([
    [404, { message: "Support request not found." }, "not-found"],
    [409, { message: "Already taken" }, "taken"],
    [409, { message: "This request is closed." }, "conflict"],
    [429, { message: "Too many messages." }, "busy"],
    [400, { message: ["message is too long"] }, "invalid"],
    [413, { message: "request entity too large" }, "invalid"],
    [401, {}, "signed-out"],
    [403, {}, "forbidden"],
    [500, {}, "server"],
    [502, "<html>", "server"],
  ])("maps %i %j to %s", async (status, body, kind) => {
    fetchMock.mockResolvedValue(json(body, status));

    await expect(failure(api.getConversation(7))).resolves.toMatchObject({ kind });
  });

  it("uses the server's words for conflicts and limits", async () => {
    fetchMock.mockResolvedValue(json({ message: "This request is closed." }, 409));

    await expect(failure(api.sendMessage(7, "x"))).resolves.toMatchObject({
      message: "This request is closed.",
    });
  });

  it("carries the other open request of a refused reopen", async () => {
    fetchMock.mockResolvedValue(
      json({ message: "You already have an open request.", openConversationId: 12 }, 409),
    );

    await expect(failure(api.sendMessage(7, "x"))).resolves.toMatchObject({
      kind: "conflict",
      openConversationId: 12,
    });
  });

  it("calls a network error offline", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    await expect(failure(api.listConversations())).resolves.toMatchObject({ kind: "offline" });
  });

  it.each([
    ["a read", () => api.getConversation(7), api.SUPPORT_TIMEOUT_MS],
    ["a message", () => api.sendMessage(7, "hi"), api.SEND_TIMEOUT_MS],
  ])("gives up on %s after its time limit", async (_name, call, limit) => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) =>
          init.signal!.addEventListener("abort", () => reject(new DOMException("", "AbortError"))),
        ),
    );
    let outcome: Failure | undefined;
    void failure(call()).then((error) => (outcome = error));

    await vi.advanceTimersByTimeAsync(limit - 1);
    expect(outcome).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);

    expect(outcome).toMatchObject({ kind: "offline" });
  });

  it("refuses an answer it could not use", async () => {
    fetchMock.mockResolvedValue(json({ conversation }));

    await expect(failure(api.getConversation(7))).resolves.toMatchObject({ kind: "server" });
  });
});

describe("an expired session", () => {
  const refreshed = () =>
    refreshSession.mockImplementation(() => {
      signedIn("session-2");
      return Promise.resolve({ data: { session: {} }, error: null });
    });

  it("is refreshed once when a customer's request answers 404", async () => {
    signedIn();
    refreshed();
    fetchMock.mockResolvedValueOnce(json({}, 404));
    fetchMock.mockResolvedValueOnce(json(thread));

    await expect(api.getConversation(7)).resolves.toEqual(thread);

    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(requests().map((r) => r.headers.Authorization)).toEqual([
      "Bearer session-1",
      "Bearer session-2",
    ]);
  });

  it("is refreshed once for requests that fail together", async () => {
    signedIn();
    refreshed();
    fetchMock.mockImplementation((_url: string, init: RequestInit) =>
      Promise.resolve(
        (init.headers as Record<string, string>).Authorization === "Bearer session-1"
          ? json({}, 404)
          : json(thread),
      ),
    );

    await expect(
      Promise.all([api.getConversation(7), api.getConversation(8), api.getConversation(9)]),
    ).resolves.toHaveLength(3);

    expect(refreshSession).toHaveBeenCalledTimes(1);
  });

  it("is not refreshed again when it was renewed during the request", async () => {
    signedIn();
    fetchMock.mockImplementationOnce(() => {
      signedIn("session-2");
      return Promise.resolve(json({}, 404));
    });
    fetchMock.mockResolvedValueOnce(json(thread));

    await expect(api.getConversation(7)).resolves.toEqual(thread);

    expect(refreshSession).not.toHaveBeenCalled();
  });

  it("shows the error when the retry answers 404 too", async () => {
    signedIn();
    refreshed();
    fetchMock.mockImplementation(() => Promise.resolve(json({}, 404)));

    await expect(failure(api.conversationTicket(7))).resolves.toMatchObject({
      kind: "not-found",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("shows the error when it cannot be refreshed", async () => {
    signedIn();
    refreshSession.mockResolvedValue({ data: { session: null }, error: new Error("revoked") });
    fetchMock.mockResolvedValue(json({}, 404));

    await expect(failure(api.getConversation(7))).resolves.toMatchObject({ kind: "not-found" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("is not refreshed for a guest", async () => {
    fetchMock.mockResolvedValue(json({}, 404));

    await failure(api.getConversation(7));

    expect(refreshSession).not.toHaveBeenCalled();
  });

  it("is refreshed when a customer's new request is refused as a guest's", async () => {
    signedIn();
    refreshed();
    fetchMock.mockResolvedValueOnce(json({ message: "name and email are required" }, 400));
    fetchMock.mockResolvedValueOnce(json({ conversation }, 201));

    await expect(api.createConversation({ message: "help" })).resolves.toMatchObject({
      created: true,
    });
  });

  it("is refreshed once when an agent request answers 401", async () => {
    signedIn();
    refreshed();
    fetchMock.mockResolvedValueOnce(json({}, 401));
    fetchMock.mockResolvedValueOnce(json({ waiting: [], mine: [] }));

    await expect(api.fetchQueue()).resolves.toMatchObject({ waiting: [] });
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });
});

describe("the agent routes", () => {
  const base = "/api/staff/support";

  it.each([
    ["queue", () => api.fetchQueue(), "GET", `${base}/queue`],
    ["get", () => api.fetchAgentConversation(7), "GET", `${base}/conversations/7`],
    ["claim", () => api.claimConversation(7), "POST", `${base}/conversations/7/claim`],
    ["release", () => api.releaseConversation(7), "POST", `${base}/conversations/7/release`],
    ["resolve", () => api.resolveConversation(7), "POST", `${base}/conversations/7/resolve`],
    ["reply", () => api.sendAgentMessage(7, "ok"), "POST", `${base}/conversations/7/messages`],
    ["ticket", () => api.agentTicket(), "POST", "/api/support/stream-ticket"],
  ])("%s calls the right address with only the session", async (_name, call, method, url) => {
    signedIn();
    saved.set("rally.support.tokens", JSON.stringify([TOKEN_A]));
    fetchMock.mockResolvedValue(
      json({ ...thread, waiting: [], mine: [], message: { id: 1 }, ticket: "t" }),
    );

    await call();

    expect(requests()).toEqual([expect.objectContaining({ method, url })]);
    expect(requests()[0].headers.Authorization).toBe("Bearer session-1");
    expect(requests()[0].headers["X-Support-Token"]).toBeUndefined();
  });

  it("reports a lost claim as Already taken", async () => {
    signedIn();
    fetchMock.mockResolvedValue(json({ message: "Already taken" }, 409));

    await expect(failure(api.claimConversation(7))).resolves.toMatchObject({
      kind: "taken",
      message: "Already taken",
    });
  });

  it("builds the agent stream address", () => {
    expect(api.agentStreamUrl("t")).toBe("/api/staff/support/stream?ticket=t");
  });
});
