import { useCallback } from "react";
import { setBallsPaused } from "../utils/ballMotion";

let shared: IntersectionObserver | undefined;

/** The drawings inside an element. CSS cannot pause their SMIL animations (<animateMotion>). */
const drawingsIn = (element: Element): SVGSVGElement[] =>
  element instanceof SVGSVGElement ? [element] : Array.from(element.querySelectorAll("svg"));

/** One observer for the whole page. It only sets an attribute on the element: no re-render. */
function observer(): IntersectionObserver {
  shared ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const element = entry.target as HTMLElement;
        element.dataset.offscreen = String(!entry.isIntersecting);
        setBallsPaused(!entry.isIntersecting, element);
        for (const drawing of drawingsIn(element)) {
          if (entry.isIntersecting) drawing.unpauseAnimations();
          else drawing.pauseAnimations();
        }
      }
    },
    // A little early, so an animation is already moving when its section scrolls into view.
    { rootMargin: "120px 0px" },
  );
  return shared;
}

/**
 * A ref for a section with looping CSS animations (glows, the ticker, a drawn line). While the
 * section is scrolled out of sight it gets `data-offscreen="true"`, global.css pauses every CSS
 * animation inside it and the drawings inside it stop their own, so the page does not paint what
 * nobody can see. The element's own className is not touched. Everything also stops while the
 * tab is hidden (utils/tabVisibility.ts).
 */
export function useWhileVisible() {
  return useCallback((element: HTMLElement | null) => {
    if (!element) return;
    observer().observe(element);
    return () => {
      observer().unobserve(element);
      delete element.dataset.offscreen;
    };
  }, []);
}
