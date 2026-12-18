import { describe, expect, it } from "vitest";
import { nextCompact } from "./headerScroll";

/** The height the header loses when it becomes compact (18px to 8px padding, top and bottom). */
const HEIGHT_CHANGE = 20;

describe("nextCompact", () => {
  it("is not compact at 150 and becomes compact at 151", () => {
    expect(nextCompact(false, 150)).toBe(false);
    expect(nextCompact(false, 151)).toBe(true);
  });

  it("stays compact at 130 and 100 once compact", () => {
    expect(nextCompact(true, 130)).toBe(true);
    expect(nextCompact(true, 100)).toBe(true);
  });

  it("leaves compact at 89", () => {
    expect(nextCompact(true, 89)).toBe(false);
  });

  it("stays not compact at 120 when not compact", () => {
    expect(nextCompact(false, 120)).toBe(false);
  });

  it("does not flip back when scroll anchoring moves the page after going compact", () => {
    let compact = false;
    let scrollY = 152;
    const states: boolean[] = [];
    for (let frame = 0; frame < 10; frame++) {
      const next = nextCompact(compact, scrollY);
      // The header changing height makes the browser move the scroll position by the same amount.
      if (next && !compact) scrollY -= HEIGHT_CHANGE;
      if (!next && compact) scrollY += HEIGHT_CHANGE;
      compact = next;
      states.push(compact);
    }
    expect(scrollY).toBe(132);
    expect(states.every(Boolean)).toBe(true);
  });
});
