import { afterEach, describe, expect, it, vi } from "vitest";
import { moveAlong, pointsAlong, setBallsPaused } from "./ballMotion";
import { syncTabVisibility } from "./tabVisibility";

/** A straight line of length 100 from (0,0) to (100,0), standing in for an SVG path. */
function fakeDocument(hidden = false) {
  const path = {
    setAttribute: vi.fn(),
    getTotalLength: () => 100,
    getPointAtLength: (at: number) => ({ x: at, y: 0 }),
  };
  vi.stubGlobal("document", { hidden, createElementNS: vi.fn(() => path) });
  return path;
}

function fakeBall(offscreen = false) {
  const animation = { pause: vi.fn(), play: vi.fn(), cancel: vi.fn() };
  const element = {
    style: { transform: "" },
    animate: vi.fn(() => animation),
    closest: vi.fn(() => (offscreen ? {} : null)),
    contains: vi.fn(() => true),
  };
  return { animation, element: element as unknown as SVGElement, raw: element };
}

afterEach(() => vi.unstubAllGlobals());

describe("pointsAlong", () => {
  it("returns evenly spaced points from the start back to the start of the path", () => {
    fakeDocument();
    const points = pointsAlong("M0 0 L100 0", 4);
    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 25, y: 0 },
      { x: 50, y: 0 },
      { x: 75, y: 0 },
      { x: 100, y: 0 },
    ]);
  });

  it("measures a path once", () => {
    const path = fakeDocument();
    pointsAlong("M0 0 L100 0 cache-test");
    pointsAlong("M0 0 L100 0 cache-test");
    expect(path.setAttribute).toHaveBeenCalledTimes(1);
  });
});

describe("moveAlong", () => {
  it("runs the journey forever, once every `seconds`, with transform keyframes", () => {
    fakeDocument();
    const { element, raw } = fakeBall();
    moveAlong(element, "M0 0 L100 0 run", 4.5);
    const [frames, timing] = raw.animate.mock.calls[0] as unknown as [
      Array<{ transform: string }>,
      Record<string, unknown>,
    ];
    expect(frames[0].transform).toBe("translate(0px, 0px)");
    expect(frames.at(-1)?.transform).toBe("translate(100px, 0px)");
    expect(timing).toMatchObject({
      duration: 4500,
      iterations: Infinity,
      easing: "linear",
      delay: 0,
    });
  });

  it("runs a trailing ball behind the first by starting its journey part-way", () => {
    fakeDocument();
    const { element, raw } = fakeBall();
    moveAlong(element, "M0 0 L100 0 lag", 7, false, 0.5);
    const timing = (raw.animate.mock.calls[0] as unknown as [unknown, { delay: number }])[1];
    // Half a second behind equals 6.5 seconds ahead in a 7 second loop.
    expect(timing.delay).toBe(-6500);
  });

  it("leaves the ball at the start with reduced motion", () => {
    fakeDocument();
    const { element, raw } = fakeBall();
    moveAlong(element, "M0 0 L100 0 still", 7, true);
    expect(raw.animate).not.toHaveBeenCalled();
    expect(raw.style.transform).toBe("translate(0px, 0px)");
  });

  it("starts paused in a hidden tab and stops for good when cleaned up", () => {
    fakeDocument(true);
    const { element, animation } = fakeBall();
    const stop = moveAlong(element, "M0 0 L100 0 hidden", 7);
    expect(animation.pause).toHaveBeenCalled();
    stop();
    expect(animation.cancel).toHaveBeenCalled();
  });
});

describe("pausing", () => {
  it("pauses and resumes the balls, and keeps one that is scrolled away paused", () => {
    fakeDocument();
    const near = fakeBall();
    const away = fakeBall(true);
    moveAlong(near.element, "M0 0 L100 0 pause", 7);
    moveAlong(away.element, "M0 0 L100 0 pause", 7);

    setBallsPaused(true);
    expect(near.animation.pause).toHaveBeenCalledTimes(1);
    expect(away.animation.pause).toHaveBeenCalledTimes(1);

    setBallsPaused(false);
    expect(near.animation.play).toHaveBeenCalledTimes(1);
    expect(away.animation.play).not.toHaveBeenCalled();
  });

  it("marks the page and pauses the drawings when the tab is hidden", () => {
    const drawing = { pauseAnimations: vi.fn(), unpauseAnimations: vi.fn(), closest: () => null };
    const awayDrawing = {
      pauseAnimations: vi.fn(),
      unpauseAnimations: vi.fn(),
      closest: () => ({}),
    };
    const doc = {
      hidden: true,
      documentElement: { dataset: {} as Record<string, string> },
      querySelectorAll: () => [drawing, awayDrawing],
    } as unknown as Document;
    vi.stubGlobal("document", doc);

    syncTabVisibility(doc);
    expect(doc.documentElement.dataset.tabHidden).toBe("true");
    expect(drawing.pauseAnimations).toHaveBeenCalled();

    (doc as { hidden: boolean }).hidden = false;
    syncTabVisibility(doc);
    expect(doc.documentElement.dataset.tabHidden).toBe("false");
    expect(drawing.unpauseAnimations).toHaveBeenCalled();
    expect(awayDrawing.unpauseAnimations).not.toHaveBeenCalled();
  });
});
