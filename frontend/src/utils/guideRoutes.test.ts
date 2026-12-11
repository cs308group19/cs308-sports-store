import { describe, expect, it } from "vitest";
import { pageOf } from "../app/navigation";
import type { Product } from "../types/models";
import { guidePath, parseGuidePath } from "./guideRoutes";
import { guidePicks } from "./guidePicks";

const at = (pathname: string) => ({ pathname, search: "" });

describe("SCRUM-134 guide addresses", () => {
  it("opens the guide view for a known guide", () => {
    expect(pageOf(at("/guides/first-running-shoe"))).toEqual({
      view: "guide",
      support: null,
      guide: "first-running-shoe",
    });
  });

  it("opens home for an unknown guide", () => {
    expect(pageOf(at("/guides/unknown"))).toEqual({ view: "home", support: null, guide: null });
    expect(pageOf(at("/guides"))).toEqual({ view: "home", support: null, guide: null });
  });

  it("still opens the login page and home", () => {
    expect(pageOf(at("/auth")).view).toBe("login");
    expect(pageOf(at("/")).view).toBe("home");
  });

  it("builds and reads the same address", () => {
    expect(guidePath("air-force-1-vs-old-skool")).toBe("/guides/air-force-1-vs-old-skool");
    expect(parseGuidePath(guidePath("training-basics-under-50"))).toBe("training-basics-under-50");
    expect(parseGuidePath("/guides/training-basics-under-50/")).toBe("training-basics-under-50");
    expect(parseGuidePath("/guides/a/b")).toBeNull();
  });
});

const product = (id: string, name: string, stock = 5) => ({ id, name, stock }) as Product;

describe("SCRUM-134 guide picks", () => {
  const picks = ["B", "A", "C"];

  it("shows the picks in the guide's order", () => {
    const list = [product("1", "A"), product("2", "B"), product("3", "C"), product("4", "D")];
    expect(guidePicks(list, picks).map((item) => item.name)).toEqual(["B", "A", "C"]);
  });

  it("fills a missing pick with another in-stock product of the category", () => {
    const list = [product("1", "A"), product("4", "D", 0), product("5", "E"), product("2", "B")];
    expect(guidePicks(list, picks).map((item) => item.name)).toEqual(["B", "A", "E"]);
  });

  it("names must match exactly", () => {
    const list = [product("1", "a"), product("2", "B ")];
    expect(guidePicks(list, picks).map((item) => item.name)).toEqual(["a", "B "]);
  });
});
