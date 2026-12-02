import { setBallsPaused } from "./ballMotion";

/**
 * SCRUM-118. While the tab is hidden, global.css pauses every CSS animation (the attribute on the
 * page element) and this pauses the drawings' own animations and the travelling balls. A drawing whose section is scrolled
 * away stays paused when the tab comes back.
 */
export function syncTabVisibility(doc: Document = document): void {
  const hidden = doc.hidden;
  doc.documentElement.dataset.tabHidden = String(hidden);
  setBallsPaused(hidden);
  for (const drawing of doc.querySelectorAll("svg")) {
    if (hidden || drawing.closest('[data-offscreen="true"]')) drawing.pauseAnimations();
    else drawing.unpauseAnimations();
  }
}
