import { describe, expect, it } from "vitest";
import type { SupportConversation, SupportStatus } from "../services/supportApi";
import {
  badgeText,
  lastUpdate,
  latest,
  newestFirst,
  openCount,
  requestDate,
  updatedLabel,
} from "./supportList";

const row = (
  id: number,
  status: SupportStatus = "waiting",
  extra: Partial<SupportConversation> = {},
): SupportConversation => ({
  id,
  status,
  preview: `request ${id}`,
  createdAt: `2026-11-0${id}T10:00:00.000Z`,
  lastMessageAt: `2026-11-0${id}T10:00:00.000Z`,
  resolvedAt: null,
  closedAt: null,
  ...extra,
});

describe("the list of requests", () => {
  it("is newest first, without changing the list it was given", () => {
    const rows = [row(1), row(3), row(2)];

    expect(newestFirst(rows).map((r) => r.id)).toEqual([3, 2, 1]);
    expect(rows.map((r) => r.id)).toEqual([1, 3, 2]);
  });

  it("puts the later id first for requests made at the same moment", () => {
    const at = { createdAt: "2026-11-01T10:00:00.000Z" };
    expect(newestFirst([row(1, "waiting", at), row(2, "waiting", at)]).map((r) => r.id)).toEqual([
      2, 1,
    ]);
  });

  it("gives the profile page the 3 latest", () => {
    expect(latest([row(1), row(2), row(3), row(4)]).map((r) => r.id)).toEqual([4, 3, 2]);
    expect(latest([row(1)])).toHaveLength(1);
    expect(latest([])).toEqual([]);
  });
});

describe("the badge", () => {
  it("counts Waiting and In progress", () => {
    const rows = (["waiting", "active", "resolved", "closed", "waiting"] as const).map((s, i) =>
      row(i + 1, s),
    );
    expect(openCount(rows)).toBe(3);
    expect(openCount([])).toBe(0);
  });

  it.each([
    [0, null],
    [-1, null],
    [1, "1"],
    [9, "9"],
    [10, "9+"],
  ])("shows %i as %j", (count, text) => {
    expect(badgeText(count)).toBe(text);
  });
});

describe("dates", () => {
  const now = new Date("2026-11-05T15:00:00.000Z");

  it("name the day a request was made", () => {
    expect(requestDate("2026-12-01T21:30:00.000Z", "UTC")).toBe("1 Dec 2026");
    expect(requestDate("2026-12-01T21:30:00.000Z", "Europe/Istanbul")).toBe("2 Dec 2026");
    expect(requestDate("rubbish")).toBe("");
  });

  it("take the newest thing that happened as the last update", () => {
    const solved = row(1, "resolved", {
      lastMessageAt: "2026-11-02T08:00:00.000Z",
      resolvedAt: "2026-11-03T09:00:00.000Z",
    });
    expect(lastUpdate(solved)).toBe("2026-11-03T09:00:00.000Z");
    expect(lastUpdate({ ...solved, closedAt: "2026-11-04T09:00:00.000Z" })).toBe(
      "2026-11-04T09:00:00.000Z",
    );
    expect(lastUpdate(row(2))).toBe("2026-11-02T10:00:00.000Z");
  });

  it("say when it was updated, with the day unless it was today", () => {
    expect(
      updatedLabel(row(1, "waiting", { lastMessageAt: "2026-11-05T14:02:00.000Z" }), now, "UTC"),
    ).toBe("Updated 14:02");
    expect(updatedLabel(row(2), now, "UTC")).toBe("Updated 2 Nov, 10:00");
  });
});
