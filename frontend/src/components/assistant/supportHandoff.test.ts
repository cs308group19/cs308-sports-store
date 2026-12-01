import { describe, expect, it } from "vitest";
import {
  ALREADY_OPEN_NOTICE,
  GONE_NOTICE,
  type Handoff,
  HANDOFF_KEY,
  type HandoffEvent,
  handoffReducer,
  initialHandoff,
  loadHandoff,
  openRequestIn,
  parseHandoff,
  saveHandoff,
  serializeHandoff,
} from "./supportHandoff";

const guest = { name: "Gus", email: "gus@example.com" };
const run = (state: Handoff, ...events: HandoffEvent[]) => events.reduce(handoffReducer, state);
const chat: HandoffEvent = { type: "chat", openRequest: null };

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

describe("the hand-off", () => {
  it("starts with Rally and no request", () => {
    expect(initialHandoff()).toMatchObject({ view: "rally", requestId: null });
  });

  describe("for a guest", () => {
    it("asks for name and email first, then the message, then shows the request", () => {
      let state = run(initialHandoff(), chat);
      expect(state.view).toBe("details");

      state = run(state, { type: "details", guest });
      expect(state).toMatchObject({ view: "compose", guest });

      state = run(state, { type: "started", id: 7, alreadyOpen: false });
      expect(state).toMatchObject({
        view: "conversation",
        requestId: 7,
        guest: null,
        notice: null,
      });
    });

    it("cannot skip the details", () => {
      const state = initialHandoff();
      expect(run(state, { type: "details", guest })).toBe(state);
    });

    it("does not ask again when going back and forth before sending", () => {
      const state = run(
        initialHandoff(),
        chat,
        { type: "details", guest },
        { type: "back", finished: false },
        chat,
      );
      expect(state).toMatchObject({ view: "compose", guest });
    });

    it("can change the details before sending", () => {
      const state = run(
        initialHandoff(),
        chat,
        { type: "details", guest },
        { type: "editDetails" },
      );
      expect(state).toMatchObject({ view: "details", guest });
    });
  });

  it("stays with Rally when the request is created after going back", () => {
    const state = run(
      initialHandoff("jamie"),
      chat,
      { type: "back", finished: false },
      { type: "started", id: 7, alreadyOpen: false },
    );
    expect(state).toMatchObject({ view: "rally", requestId: 7 });
  });

  it("takes a signed-in customer straight to the message", () => {
    const state = run(initialHandoff("jamie"), chat);
    expect(state.view).toBe("compose");
    expect(run(state, { type: "editDetails" })).toBe(state);
  });

  it("goes to the open request instead of starting another", () => {
    const state = run(initialHandoff(), { type: "chat", openRequest: 3 });
    expect(state).toMatchObject({ view: "conversation", requestId: 3 });
  });

  it("says so when the message went to a request that was already open", () => {
    const state = run(initialHandoff("jamie"), chat, {
      type: "started",
      id: 3,
      alreadyOpen: true,
    });
    expect(state.notice).toBe(ALREADY_OPEN_NOTICE);
  });

  it("switches to the request the backend names", () => {
    const state = run(initialHandoff("jamie"), { type: "switch", id: 9, notice: "Continue here" });
    expect(state).toMatchObject({ view: "conversation", requestId: 9, notice: "Continue here" });
  });

  describe("Back to Rally", () => {
    const following = run(initialHandoff(), { type: "chat", openRequest: 3 });

    it("keeps an open request to come back to", () => {
      const state = run(following, { type: "back", finished: false });
      expect(state).toMatchObject({ view: "rally", requestId: 3 });
      expect(run(state, { type: "resume" })).toMatchObject({
        view: "conversation",
        requestId: 3,
      });
    });

    it("forgets a closed one", () => {
      const state = run(following, { type: "back", finished: true });
      expect(state.requestId).toBeNull();
      expect(run(state, { type: "resume" })).toBe(state);
    });
  });

  it("keeps a solved request reachable while a new one is being written", () => {
    const state = run(initialHandoff("jamie"), { type: "chat", openRequest: 3 }, chat);
    expect(state).toMatchObject({ view: "compose", requestId: 3 });
  });

  it("starts over for a new request after one is closed", () => {
    const state = run(initialHandoff(), { type: "chat", openRequest: 3 }, { type: "new" });
    expect(state).toMatchObject({ view: "details", requestId: null });
  });

  it("returns to Rally and says why when the request is gone", () => {
    const state = run(initialHandoff(), { type: "chat", openRequest: 3 }, { type: "gone" });
    expect(state).toMatchObject({ view: "rally", requestId: null, notice: GONE_NOTICE });
  });

  it("takes up a request found on the server only when it follows none", () => {
    expect(run(initialHandoff(), { type: "found", id: 4 })).toMatchObject({
      view: "rally",
      requestId: 4,
    });
    const following = run(initialHandoff(), { type: "chat", openRequest: 3 });
    expect(run(following, { type: "found", id: 4 })).toBe(following);
  });

  describe("when the account changes", () => {
    it("keeps a guest's request after they sign in", () => {
      const state = run(
        initialHandoff(),
        { type: "chat", openRequest: 3 },
        { type: "account", userId: "jamie" },
      );
      expect(state).toMatchObject({ owner: "jamie", view: "conversation", requestId: 3 });
    });

    it("drops the details form of a guest who signs in", () => {
      const state = run(initialHandoff(), chat, { type: "account", userId: "jamie" });
      expect(state.view).toBe("compose");
    });

    it.each([null, "other"])("forgets a customer's request when the user becomes %j", (userId) => {
      const state = run(
        initialHandoff("jamie"),
        { type: "chat", openRequest: 3 },
        { type: "account", userId },
      );
      expect(state).toEqual(initialHandoff(userId));
    });

    it("changes nothing for the same account", () => {
      const state = initialHandoff("jamie");
      expect(run(state, { type: "account", userId: "jamie" })).toBe(state);
    });
  });

  describe("saved in the browser", () => {
    it("survives a reload", () => {
      const storage = memoryStorage();
      saveHandoff(() => storage, run(initialHandoff(), { type: "chat", openRequest: 3 }));

      expect(loadHandoff(() => storage, null)).toMatchObject({
        view: "conversation",
        requestId: 3,
      });
      expect([...storage.values.keys()]).toEqual([HANDOFF_KEY]);
    });

    it("never holds a name or an email", () => {
      const state = run(initialHandoff(), chat, { type: "details", guest });
      expect(serializeHandoff(state)).toBe('{"owner":null,"requestId":null,"view":"rally"}');
    });

    it("is not shown to another account", () => {
      const storage = memoryStorage();
      saveHandoff(() => storage, run(initialHandoff("jamie"), { type: "chat", openRequest: 3 }));

      expect(loadHandoff(() => storage, null)).toEqual(initialHandoff(null));
      expect(loadHandoff(() => storage, "jamie").requestId).toBe(3);
    });

    it.each([
      null,
      "{",
      "[]",
      "null",
      '{"requestId":-1,"view":"conversation"}',
      '{"requestId":"abc","view":"conversation"}',
      '{"requestId":1.5,"view":"conversation"}',
      '{"view":"conversation"}',
    ])("ignores %j", (raw) => {
      expect(parseHandoff(raw)).toMatchObject({ view: "rally", requestId: null });
    });

    it("works when storage is blocked", () => {
      const blocked = () => {
        throw new Error("SecurityError");
      };
      expect(loadHandoff(blocked, "jamie")).toEqual(initialHandoff("jamie"));
      expect(() => saveHandoff(blocked, initialHandoff())).not.toThrow();
    });
  });

  it.each([
    [[], null],
    [[{ id: 5, status: "resolved" }], null],
    [
      [
        { id: 5, status: "closed" },
        { id: 4, status: "active" },
        { id: 3, status: "waiting" },
      ],
      4,
    ],
    [[{ id: 6, status: "waiting" }], 6],
  ])("finds the open request in %j", (list, id) => {
    expect(openRequestIn(list)).toBe(id);
  });
});
