import { describe, expect, it } from "vitest";
import type {
  AgentConversation,
  ConversationDetail,
  SupportEvent,
  SupportMessage,
  SupportStatus,
} from "../services/supportApi";
import {
  addAgentMessage,
  applyAgentDetail,
  applyDetail,
  applyStatus,
  applyStreamEvent,
  compareIds,
  emptyThread,
  mergeById,
  type StatusUpdate,
} from "./supportThread";

const message = (id: number, body = `m${id}`): SupportMessage => ({
  id,
  senderType: "guest",
  senderName: null,
  attachments: [],
  body,
  createdAt: "2026-12-01T09:00:00.000Z",
});

const event = (id: number, toStatus: SupportStatus): SupportEvent => ({
  id,
  fromStatus: null,
  toStatus,
  actorType: "agent",
  actorName: "Sam",
  note: null,
  createdAt: "2026-12-01T09:00:00.000Z",
});

const detail = (
  status: SupportStatus,
  events: SupportEvent[],
  messages: SupportMessage[] = [],
  position: number | null = status === "waiting" ? 2 : null,
): ConversationDetail => ({
  conversation: {
    id: 7,
    status,
    preview: "",
    createdAt: "",
    lastMessageAt: "",
    resolvedAt: null,
    closedAt: null,
  },
  messages,
  events,
  queuePosition: position,
  agentName: status === "active" ? "Sam" : null,
  lastHandledBy: null,
  isOpenNow: true,
  nextOpenAt: null,
});

const update = (status: SupportStatus, change: SupportEvent | null): StatusUpdate => ({
  status,
  queuePosition: status === "waiting" ? 1 : null,
  agentName: status === "active" ? "Sam" : null,
  lastHandledBy: null,
  isOpenNow: true,
  event: change,
});

const created = event(1, "waiting");
const claimed = event(2, "active");

describe("ids", () => {
  it("compare as numbers, however large", () => {
    expect([10, 9, "9223372036854775807", 100].sort(compareIds)).toEqual([
      9,
      10,
      100,
      "9223372036854775807",
    ]);
    expect(compareIds("12", 12)).toBe(0);
  });

  it("merge lists once each, in order, the newer copy winning", () => {
    expect(
      mergeById([message(2, "old"), message(3)], [message(1), message(2, "new")]).map(
        (m) => m.body,
      ),
    ).toEqual(["m1", "new", "m3"]);
  });
});

describe("a customer's thread", () => {
  it("is filled by a load", () => {
    const thread = applyDetail(emptyThread, detail("waiting", [created], [message(1)]), 0);

    expect(thread).toMatchObject({ loaded: true, status: "waiting", queuePosition: 2 });
    expect(thread.messages).toHaveLength(1);
  });

  it("shows a message once when the send, the stream and a load all bring it", () => {
    let thread = applyDetail(emptyThread, detail("waiting", [created], [message(1)]), 0);
    thread = applyStreamEvent(thread, "message", { conversationId: 7, message: message(2) });
    thread = applyStreamEvent(thread, "message", { conversationId: 7, message: message(2) });
    thread = applyDetail(thread, detail("waiting", [created], [message(1), message(2)]), 0);

    expect(thread.messages.map((m) => m.id)).toEqual([1, 2]);
  });

  it("keeps a message the stream delivered while an older load was on its way", () => {
    let thread = applyStreamEvent(emptyThread, "message", { message: message(2) });
    thread = applyDetail(thread, detail("waiting", [created], [message(1)]), 0);

    expect(thread.messages.map((m) => m.id)).toEqual([1, 2]);
  });

  it("does not go back to Waiting when a load from before the claim arrives late", () => {
    let thread = applyDetail(emptyThread, detail("waiting", [created]), 0);
    const since = thread.revision;
    thread = applyStatus(thread, update("active", claimed));
    thread = applyDetail(thread, detail("waiting", [created]), since);

    expect(thread).toMatchObject({ status: "active", agentName: "Sam", queuePosition: null });
    expect(thread.events.map((e) => e.id)).toEqual([1, 2]);
  });

  it("keeps a newer queue position than a load that was sent before it", () => {
    let thread = applyDetail(emptyThread, detail("waiting", [created]), 0);
    const since = thread.revision;
    thread = applyStreamEvent(thread, "queue", { queuePosition: 1, isOpenNow: true });
    thread = applyDetail(thread, detail("waiting", [created]), since);

    expect(thread.queuePosition).toBe(1);
  });

  it("takes the status from a load sent after the stream last spoke", () => {
    let thread = applyStatus(emptyThread, update("waiting", null));
    thread = applyDetail(thread, detail("waiting", [created], [], 4), thread.revision);

    expect(thread.queuePosition).toBe(4);
  });

  it("takes a newer history from a load even after the stream spoke", () => {
    let thread = applyDetail(emptyThread, detail("waiting", [created]), 0);
    const since = thread.revision;
    thread = applyStreamEvent(thread, "queue", { queuePosition: 1, isOpenNow: true });
    thread = applyDetail(thread, detail("active", [created, claimed]), since);

    expect(thread.status).toBe("active");
  });

  it("believes the first event of a new connection", () => {
    let thread = applyDetail(emptyThread, detail("waiting", [created]), 0);
    thread = applyStatus(thread, update("active", null));

    expect(thread.status).toBe("active");
  });

  it("adds the line of an old change without applying it", () => {
    let thread = applyDetail(emptyThread, detail("active", [created, claimed]), 0);
    thread = applyStatus(thread, update("waiting", created));

    expect(thread.status).toBe("active");
    expect(thread.events).toHaveLength(2);
  });

  it("ignores a queue position once the request is no longer waiting", () => {
    let thread = applyDetail(emptyThread, detail("active", [created, claimed]), 0);
    thread = applyStreamEvent(thread, "queue", { queuePosition: 3, isOpenNow: true });

    expect(thread.queuePosition).toBeNull();
  });

  it.each([
    ["status", null],
    ["status", {}],
    ["queue", "x"],
    ["message", {}],
    ["error", { anything: 1 }],
  ])("is not changed by a %s event carrying %j", (type, data) => {
    expect(applyStreamEvent(emptyThread, type, data)).toBe(emptyThread);
  });
});

describe("an agent's copy of a request", () => {
  const agent = (id: number, events: SupportEvent[], messages: SupportMessage[] = []) =>
    ({ conversation: { id }, events, messages, isMine: events.length > 1 }) as AgentConversation;

  it("is replaced when another request is opened", () => {
    const next = agent(8, [created]);
    expect(applyAgentDetail(agent(7, [created, claimed]), next)).toBe(next);
    expect(applyAgentDetail(null, next)).toBe(next);
  });

  it("keeps messages that arrived during the load", () => {
    const shown = addAgentMessage(agent(7, [created], [message(1)]), 7, message(2));

    const result = applyAgentDetail(shown, agent(7, [created, claimed], [message(1)]));

    expect(result.messages.map((m) => m.id)).toEqual([1, 2]);
    expect(result.isMine).toBe(true);
  });

  it("only takes the messages of a load older than what is shown", () => {
    const result = applyAgentDetail(
      agent(7, [created, claimed]),
      agent(7, [created], [message(3)]),
    );

    expect(result.isMine).toBe(true);
    expect(result.messages.map((m) => m.id)).toEqual([3]);
  });

  it("ignores a message of another request", () => {
    const shown = agent(7, [created]);
    expect(addAgentMessage(shown, 8, message(1))).toBe(shown);
    expect(addAgentMessage(null, 8, message(1))).toBeNull();
  });
});
