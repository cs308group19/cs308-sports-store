import { describe, expect, it, vi } from "vitest";
import type { ActiveEntry, AgentQueue, QueueEntry } from "../services/supportApi";
import {
  arrivalMessage,
  coalesced,
  markSeen,
  newArrivals,
  replyState,
  trackSeen,
  unreadChats,
} from "./supportDesk";

const waiting = (id: number, extra: Partial<QueueEntry> = {}): QueueEntry => ({
  id,
  customerName: "Guest",
  preview: "help",
  waitingSince: "2026-12-01T09:00:00.000Z",
  waitingSeconds: 0,
  isReopened: false,
  lastHandledBy: null,
  ...extra,
});
const chat = (id: number, lastMessageAt: string): ActiveEntry => ({
  id,
  customerName: "Guest",
  preview: "help",
  claimedAt: null,
  lastMessageAt,
});
const queue = (waitingList: QueueEntry[], mine: ActiveEntry[] = []): AgentQueue => ({
  waiting: waitingList,
  mine,
  isOpenNow: true,
  nextOpenAt: null,
});
const none = new Set<string>();
const T1 = "2026-12-01T09:00:00.000Z";
const T2 = "2026-12-01T09:05:00.000Z";

describe("new requests", () => {
  it("are not announced when the page opens", () => {
    const first = newArrivals(null, queue([waiting(1)], [chat(2, T1)]), none);
    expect(first.arrived).toEqual([]);
    expect([...first.known]).toEqual(["1", "2"]);
  });

  it("are announced once", () => {
    const first = newArrivals(null, queue([waiting(1)]), none);
    const second = newArrivals(first.known, queue([waiting(1), waiting(3)]), none);
    expect(second.arrived.map((entry) => entry.id)).toEqual([3]);
    expect(newArrivals(second.known, queue([waiting(1), waiting(3)]), none).arrived).toEqual([]);
  });

  it("do not include a request that was released back to the queue", () => {
    const first = newArrivals(null, queue([], [chat(2, T1)]), none);
    expect(newArrivals(first.known, queue([waiting(2)]), none).arrived).toEqual([]);
  });

  it("include a reopened request the page had seen before", () => {
    const first = newArrivals(null, queue([], [chat(2, T1)]), none);
    const next = newArrivals(
      first.known,
      queue([waiting(2, { isReopened: true })]),
      new Set(["2"]),
    );
    expect(next.arrived.map((entry) => entry.id)).toEqual([2]);
  });

  it("include one never seen even when only polling", () => {
    const first = newArrivals(null, queue([]), none);
    expect(
      newArrivals(first.known, queue([waiting(9, { isReopened: true })]), none).arrived,
    ).toHaveLength(1);
  });

  it.each([
    [[waiting(1)], "New support request from a guest"],
    [[waiting(1, { customerName: "Jamie Rivera" })], "New support request from Jamie Rivera"],
    [[waiting(1, { isReopened: true })], "A request from a guest was reopened"],
    [[waiting(1), waiting(2)], "2 new support requests are waiting"],
  ])("are put into words %#", (arrived, words) => {
    expect(arrivalMessage(arrived)).toBe(words);
  });
});

describe("new messages", () => {
  const mine = [chat(1, T1), chat(2, T1)];
  const seen = trackSeen({}, mine, null);

  it("do not mark chats when the page opens", () => {
    expect(unreadChats(seen, mine, null).size).toBe(0);
  });

  it("mark a chat that is not open", () => {
    const later = [chat(1, T2), chat(2, T1)];
    expect([...unreadChats(trackSeen(seen, later, null), later, null)]).toEqual(["1"]);
  });

  it("do not mark the open chat, which counts as read", () => {
    const later = [chat(1, T2), chat(2, T1)];
    expect(unreadChats(seen, later, "1").size).toBe(0);
    const read = trackSeen(seen, later, "1");
    // Still read after switching to another chat.
    expect(unreadChats(read, later, "2").size).toBe(0);
  });

  it("do not come back for a message already shown, such as the agent's own", () => {
    const own = markSeen(seen, "1", T2);
    expect(unreadChats(own, [chat(1, T2), chat(2, T1)], "2").size).toBe(0);
  });

  it("never move the read mark back", () => {
    const read = markSeen(seen, "1", T2);
    expect(markSeen(read, "1", T1)).toBe(read);
  });

  it("forget chats that are no longer mine", () => {
    expect(Object.keys(trackSeen(seen, [chat(2, T1)], null))).toEqual(["2"]);
  });
});

describe("replying", () => {
  const request = (status: "waiting" | "active" | "resolved" | "closed", isMine = false) => ({
    conversation: { status },
    isMine,
    assignedAgent: { id: "k", name: "Kim Helper" },
  });

  it("is open only to the agent who has an active request", () => {
    expect(replyState(request("active", true))).toEqual({ canReply: true, hint: "" });
  });

  it.each([
    [request("waiting"), "Claim this request to reply."],
    [request("active"), "Kim Helper is handling this request."],
    [request("resolved", true), "Resolved. If the customer replies, it returns to the queue."],
    [request("closed", true), "This request is closed."],
  ])("is refused with a reason %#", (row, hint) => {
    expect(replyState(row)).toEqual({ canReply: false, hint });
  });
});

describe("coalesced loads", () => {
  function setUp() {
    const finish: (() => void)[] = [];
    const work = vi.fn(() => new Promise<void>((resolve) => finish.push(resolve)));
    return { work, load: coalesced(work), finishNext: () => finish.shift()!() };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("runs once more for any number of calls made while loading", async () => {
    const t = setUp();
    const first = t.load();
    const others = [t.load(), t.load(), t.load()];
    expect(t.work).toHaveBeenCalledTimes(1);

    t.finishNext();
    await first;
    await settle();
    expect(t.work).toHaveBeenCalledTimes(2);
    t.finishNext();
    await Promise.all(others);
    expect(t.work).toHaveBeenCalledTimes(2);
  });

  it("starts again once idle", async () => {
    const t = setUp();
    const first = t.load();
    t.finishNext();
    await first;
    void t.load();
    expect(t.work).toHaveBeenCalledTimes(2);
  });

  it("passes failures to the caller and still runs the next one", async () => {
    const work = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue();
    const load = coalesced(work);
    const first = load();
    const second = load();

    await expect(first).rejects.toThrow("offline");
    await expect(second).resolves.toBeUndefined();
    await expect(load()).resolves.toBeUndefined();
    expect(work).toHaveBeenCalledTimes(3);
  });
});
