/**
 * SCRUM-118. A ball that travels along a path, for the logo, the Rally bubble and the intro.
 *
 * This used to be an SVG <animateMotion>. That kind of animation makes the browser build a whole
 * new frame sixty times a second even though only a few pixels move, and the logo and the bubble
 * are always on screen, so the page was never idle (about 7% of the main thread for each ball).
 * The same journey as transform keyframes costs next to nothing.
 *
 * Every ball can be paused: while its section is scrolled away (hooks/useWhileVisible.ts) and
 * while the tab is hidden (utils/tabVisibility.ts).
 */
const SVG_NS = "http://www.w3.org/2000/svg";
/** Points along a path. About one every 1.5 px at the size of the logo. */
const SAMPLES = 96;

const sampled = new Map<string, Array<{ x: number; y: number }>>();

/** Evenly spaced points along `path`, from its start back to its start (the paths are loops). */
export function pointsAlong(path: string, count = SAMPLES): Array<{ x: number; y: number }> {
  const known = sampled.get(path);
  if (known) return known;
  const shape = document.createElementNS(SVG_NS, "path");
  shape.setAttribute("d", path);
  const length = shape.getTotalLength();
  const points = Array.from({ length: count + 1 }, (_, index) => {
    const point = shape.getPointAtLength((length * index) / count);
    return { x: +point.x.toFixed(2), y: +point.y.toFixed(2) };
  });
  sampled.set(path, points);
  return points;
}

const balls = new Map<Element, Animation>();

/**
 * Starts the ball moving along the path, once every `seconds`, `lagSeconds` behind a ball that
 * started at the same moment (the trail). Returns what stops it. With `still` (reduced motion)
 * the ball waits at the start of the path.
 */
export function moveAlong(
  element: SVGElement,
  path: string,
  seconds: number,
  still = false,
  lagSeconds = 0,
): () => void {
  const points = pointsAlong(path);
  const at = (point: { x: number; y: number }) => `translate(${point.x}px, ${point.y}px)`;
  if (still || typeof element.animate !== "function") {
    element.style.transform = at(points[0]);
    return () => undefined;
  }
  const animation = element.animate(
    points.map((point) => ({ transform: at(point) })),
    {
      duration: seconds * 1000,
      iterations: Infinity,
      easing: "linear",
      // A negative delay starts the journey part-way, so this one runs `lagSeconds` behind.
      delay: lagSeconds ? -(seconds - lagSeconds) * 1000 : 0,
    },
  );
  if (document.hidden) animation.pause();
  balls.set(element, animation);
  return () => {
    balls.delete(element);
    animation.cancel();
  };
}

/** Pauses or resumes the balls inside `root` (or all of them). */
export function setBallsPaused(paused: boolean, root: Element | Document = document): void {
  for (const [element, animation] of balls) {
    if (root !== document && !root.contains(element)) continue;
    // A ball in a section that is scrolled away stays paused when the tab comes back.
    if (!paused && element.closest('[data-offscreen="true"]')) continue;
    if (paused) animation.pause();
    else animation.play();
  }
}
