import { describe, expect, it } from "vitest";
import {
  filterProblem,
  hasFilters,
  historyQuery,
  NO_FILTERS,
  pageCount,
  rangeLabel,
} from "./supportHistory";

describe("the history's filters", () => {
  it("send nothing when empty", () => {
    expect(historyQuery(NO_FILTERS)).toBe("");
    expect(hasFilters(NO_FILTERS)).toBe(false);
    expect(hasFilters({ ...NO_FILTERS, q: "  " })).toBe(false);
  });

  it("send what is filled in", () => {
    const filters = {
      status: "closed" as const,
      from: "2026-11-01",
      to: "2026-11-30",
      agentId: "a-1",
      q: "  gus@example.com ",
    };
    expect(Object.fromEntries(new URLSearchParams(historyQuery(filters, 2)))).toEqual({
      status: "closed",
      from: "2026-11-01",
      to: "2026-11-30",
      agentId: "a-1",
      q: "gus@example.com",
      page: "2",
    });
    expect(hasFilters(filters)).toBe(true);
  });

  it("encode a search safely", () => {
    const query = historyQuery({ ...NO_FILTERS, q: "a&page=9 100%+\u0000" });
    expect(new URLSearchParams(query).get("q")).toBe("a&page=9 100%+");
    expect(new URLSearchParams(query).has("page")).toBe(false);
  });

  it("hold the search to 100 characters", () => {
    const query = historyQuery({ ...NO_FILTERS, q: "a".repeat(150) });
    expect(new URLSearchParams(query).get("q")).toHaveLength(100);
  });

  it("leave out page 1", () => {
    expect(historyQuery(NO_FILTERS, 1)).toBe("");
    expect(historyQuery(NO_FILTERS, 3)).toBe("page=3");
  });

  it.each([
    ["2026-12-02", "2026-12-01", true],
    ["2026-12-01", "2026-12-01", false],
    ["2026-12-01", "", false],
    ["", "2026-12-01", false],
  ])("refuse a range from %j to %j: %s", (from, to, refused) => {
    expect(filterProblem({ ...NO_FILTERS, from, to }) !== null).toBe(refused);
  });
});

describe("the history's pages", () => {
  it.each([
    [0, 1],
    [1, 1],
    [25, 1],
    [26, 2],
    [51, 3],
  ])("counts the pages of %i requests as %i", (total, pages) => {
    expect(pageCount(total, 25)).toBe(pages);
  });

  it.each([
    [0, 1, "No requests"],
    [1, 1, "1 of 1"],
    [27, 1, "1–25 of 27"],
    [27, 2, "26–27 of 27"],
    [26, 2, "26 of 26"],
    [27, 3, "0 of 27"],
  ])("says where %i requests on page %i stand", (total, page, label) => {
    expect(rangeLabel(total, page, 25)).toBe(label);
  });
});
