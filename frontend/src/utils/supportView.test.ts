import { describe, expect, it } from "vitest";
import type { SupportEvent, SupportMessage, SupportStatus } from "../services/supportApi";
import {
  checkGuestDetails,
  cleanMessage,
  clockTime,
  eventLine,
  offlineDraftNotice,
  offlineNotice,
  presenceLine,
  queueLabel,
  STATUS_LABELS,
  statusChipClass,
  timeline,
  waitingLabel,
} from "./supportView";

const event = (
  fromStatus: SupportStatus | null,
  toStatus: SupportStatus,
  extra: Partial<SupportEvent> = {},
): SupportEvent => ({
  id: 1,
  fromStatus,
  toStatus,
  actorType: "agent",
  actorName: "Sam",
  note: null,
  createdAt: "2026-12-01T11:02:00.000Z",
  ...extra,
});

describe("status chips", () => {
  it.each([
    ["waiting", "Waiting"],
    ["active", "In progress"],
    ["resolved", "Resolved"],
    ["closed", "Closed"],
  ] as const)("label %s as %s", (status, label) => {
    expect(STATUS_LABELS[status]).toBe(label);
    expect(statusChipClass(status)).toBe(`support-chip is-${status}`);
  });
});

describe("the queue position", () => {
  it.each([
    [1, "#1 in queue"],
    [2, "#2 in queue"],
    [27, "#27 in queue"],
    [null, null],
    [0, null],
  ])("shows %j as %j", (position, label) => {
    expect(queueLabel(position)).toBe(label);
  });
});

describe("the line under the title", () => {
  const standing = {
    queuePosition: 2,
    agentName: null as string | null,
    lastHandledBy: null as string | null,
  };

  it.each([
    [{ status: "waiting" as const }, "#2 in queue"],
    [{ status: "waiting" as const, queuePosition: null }, "In the queue"],
    [{ status: "waiting" as const, lastHandledBy: "Sam" }, "#2 in queue · last handled by Sam"],
    [{ status: "active" as const, agentName: "Sam" }, "Sam is here"],
    [{ status: "active" as const }, "An agent is here"],
    [{ status: "resolved" as const, agentName: "Sam" }, "Solved by Sam"],
    [{ status: "resolved" as const }, "Solved"],
    [{ status: "closed" as const, agentName: "Sam" }, "This request is closed"],
    [{ status: null }, "Connecting…"],
  ])("for %j is %j", (change, line) => {
    expect(presenceLine({ ...standing, ...change })).toBe(line);
  });
});

describe("the offline wording", () => {
  const hours = "weekdays 09:00–18:00";

  it("is the plan's text while a request waits and the team is closed", () => {
    expect(offlineNotice({ status: "waiting", isOpenNow: false }, hours)).toBe(
      "We're offline right now (weekdays 09:00–18:00). Your message is in the queue and an agent will reply here. You can close this and come back any time.",
    );
  });

  it.each([
    ["waiting", true],
    ["waiting", null],
    ["active", false],
    ["resolved", false],
    ["closed", false],
    [null, false],
  ] as const)("is not shown for %j with isOpenNow %j", (status, isOpenNow) => {
    expect(offlineNotice({ status, isOpenNow }, hours)).toBeNull();
  });

  it("does not claim a message is queued before one is sent", () => {
    expect(offlineDraftNotice(hours)).toContain("offline right now (weekdays 09:00–18:00)");
    expect(offlineDraftNotice(hours)).not.toContain("is in the queue");
  });
});

describe("the history lines", () => {
  it.each([
    [event(null, "waiting", { actorType: "guest", actorName: null }), "You asked for a person"],
    [event("waiting", "active"), "Sam claimed this"],
    [event("active", "waiting"), "Sam put this back in the queue"],
    [event("active", "resolved"), "Resolved by Sam"],
    [event("resolved", "waiting", { actorType: "customer", actorName: null }), "Reopened by you"],
    [event("active", "closed", { actorType: "guest", actorName: null }), "Closed by you"],
    [
      event("resolved", "closed", { actorType: "system", actorName: null }),
      "Closed automatically after 7 days",
    ],
    [event("waiting", "waiting", { note: "Linked to your account" }), "Linked to your account"],
  ])("tell the customer %#", (row, line) => {
    expect(eventLine(row, "customer")).toBe(line);
  });

  it.each([
    [event(null, "waiting", { actorName: "Gus Guest" }), "Gus Guest asked for a person"],
    [event("waiting", "active", { actorName: "Sam Support" }), "Sam Support claimed this"],
    [event("resolved", "waiting", { actorName: "Gus Guest" }), "Reopened by Gus Guest"],
    [event("waiting", "closed", { actorType: "guest", actorName: "Gus" }), "Closed by Gus"],
    [
      event("waiting", "waiting", { actorType: "customer", note: "Linked to your account" }),
      "Linked to the customer's account",
    ],
  ])("name people for the agent %#", (row, line) => {
    expect(eventLine(row, "agent")).toBe(line);
  });
});

describe("times", () => {
  const now = new Date("2026-12-01T15:00:00.000Z");

  it("show the hour today and the day otherwise", () => {
    expect(clockTime("2026-12-01T11:02:00.000Z", now, "UTC")).toBe("11:02");
    expect(clockTime("2026-12-01T11:02:00.000Z", now, "Europe/Istanbul")).toBe("14:02");
    expect(clockTime("2026-11-30T23:59:00.000Z", now, "UTC")).toBe("30 Nov, 23:59");
    // The same day and month a year earlier is not today.
    expect(clockTime("2025-12-01T11:02:00.000Z", now, "UTC")).toBe("1 Dec, 11:02");
    expect(clockTime("rubbish", now)).toBe("");
  });

  it.each([
    [0, "Just now"],
    [59, "Just now"],
    [60, "1 min"],
    [59 * 60 + 59, "59 min"],
    [60 * 60, "1 h"],
    [2 * 60 * 60 + 10 * 60, "2 h 10 min"],
    [24 * 60 * 60, "1 day"],
    [3 * 24 * 60 * 60 + 5, "3 days"],
    [-30, "Just now"],
  ])("count a wait of %i seconds as %s", (seconds, label) => {
    const since = new Date(now.getTime() - seconds * 1000).toISOString();
    expect(waitingLabel(since, now)).toBe(label);
  });
});

describe("the timeline", () => {
  const message = (id: number, createdAt: string): SupportMessage => ({
    id,
    senderType: "guest",
    senderName: null,
    body: `m${id}`,
    createdAt,
    attachments: [],
  });

  it("puts a change before the messages saved with it", () => {
    const items = timeline(
      [
        message(1, "2026-12-01T09:00:00.000Z"),
        message(2, "2026-12-01T09:00:00.000Z"),
        message(3, "2026-12-01T09:05:00.000Z"),
      ],
      [
        event(null, "waiting", { id: 10, createdAt: "2026-12-01T09:00:00.000Z" }),
        event("waiting", "active", { id: 11, createdAt: "2026-12-01T09:02:00.000Z" }),
      ],
    );

    expect(items.map((item) => item.key)).toEqual(["e10", "m1", "m2", "e11", "m3"]);
  });
});

describe("guest details", () => {
  it("are trimmed, with the email in lower case", () => {
    expect(checkGuestDetails({ name: " Gus Guest ", email: " Gus@Example.COM " })).toEqual({
      details: { name: "Gus Guest", email: "gus@example.com" },
      errors: {},
    });
  });

  it("are both required", () => {
    expect(checkGuestDetails({ name: "  ", email: "" }).errors).toEqual({
      name: "Enter your name.",
      email: "Enter your email address.",
    });
  });

  it.each(["a".repeat(121), "Gus\nGuest", "Gus\u0007"])("refuse the name %j", (name) => {
    expect(checkGuestDetails({ name, email: "a@b.co" }).errors.name).toBeDefined();
  });

  it.each([
    "gus",
    "gus@",
    "@example.com",
    "gus@example",
    "gus@exa mple.com",
    "gus@@example.com",
    "a@b.co, c@d.co",
    "gus@example.c",
    `${"a".repeat(250)}@b.co`,
  ])("refuse the email %j", (email) => {
    expect(checkGuestDetails({ name: "Gus", email }).errors.email).toBeDefined();
  });

  it.each(["gus@example.com", "gus.o'brien+shop@mail.example.co.uk", "a@b.co"])(
    "accept the email %s",
    (email) => {
      expect(checkGuestDetails({ name: "Gus", email }).errors).toEqual({});
    },
  );
});

describe("a message", () => {
  it("is trimmed, free of null bytes and at most 2000 characters", () => {
    expect(cleanMessage("  a\u0000b  ")).toBe("ab");
    expect(cleanMessage("x".repeat(2100))).toHaveLength(2000);
    expect(cleanMessage(" \n ")).toBe("");
  });
});
