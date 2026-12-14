/** Shared-element flight geometry for the RALLY header logo moving into and out of the auth panel. */

export const AUTH_LOGO_SCALE = 2;
export const LOGO_FLIGHT_ENTER_MS = 640;
export const LOGO_FLIGHT_EXIT_MS = 360;
export const LOGO_FLIGHT_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

export type BrandLogoSlot = "header" | "auth";

/** Returning from the auth page back to the header runs brisker than the entrance into auth. */
export function logoFlightDuration(target: BrandLogoSlot): number {
  return target === "auth" ? LOGO_FLIGHT_ENTER_MS : LOGO_FLIGHT_EXIT_MS;
}

export interface LogoRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface LogoSize {
  width: number;
  height: number;
}

export interface LogoFlightKeyframes {
  fromTransform: string;
  toTransform: string;
}

/** True when a measured logo box is rendered (non-zero) and intersects the viewport. */
export function isRectVisible(rect: LogoRect, viewportWidth: number, viewportHeight: number): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  if (viewportWidth <= 0 || viewportHeight <= 0) return false;
  const right = rect.left + rect.width;
  const bottom = rect.top + rect.height;
  return right > 0 && rect.left < viewportWidth && bottom > 0 && rect.top < viewportHeight;
}

/**
 * Computes GPU-composited `translate3d + scale` transforms that move a `position: fixed; top: 0; left: 0`
 * flight box (whose untransformed dimensions are `natural` with `transform-origin: center center`)
 * cleanly from `from` to `to`.
 */
export function computeLogoFlight(
  from: LogoRect,
  to: LogoRect,
  natural: LogoSize,
): LogoFlightKeyframes | null {
  if (
    from.width <= 0 ||
    from.height <= 0 ||
    to.width <= 0 ||
    to.height <= 0 ||
    natural.width <= 0 ||
    natural.height <= 0
  ) {
    return null;
  }

  const fromCx = from.left + from.width / 2;
  const fromCy = from.top + from.height / 2;
  const toCx = to.left + to.width / 2;
  const toCy = to.top + to.height / 2;

  const fromScale = from.width / natural.width;
  const toScale = to.width / natural.width;

  const distance = Math.hypot(toCx - fromCx, toCy - fromCy);
  if (distance < 1 && Math.abs(toScale - fromScale) < 0.01) return null;

  const halfW = natural.width / 2;
  const halfH = natural.height / 2;

  const fromX = +(fromCx - halfW).toFixed(2);
  const fromY = +(fromCy - halfH).toFixed(2);
  const toX = +(toCx - halfW).toFixed(2);
  const toY = +(toCy - halfH).toFixed(2);

  return {
    fromTransform: `translate3d(${fromX}px, ${fromY}px, 0) scale(${+fromScale.toFixed(4)})`,
    toTransform: `translate3d(${toX}px, ${toY}px, 0) scale(${+toScale.toFixed(4)})`,
  };
}

function measureSelector(selector: string): LogoRect | null {
  if (typeof document === "undefined" || typeof window === "undefined") return null;
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  const plain: LogoRect = {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
  return isRectVisible(plain, window.innerWidth, window.innerHeight) ? plain : null;
}

/**
 * Reads the currently visible origin logo rect before a route switch. If a logo flight is already
 * mid-air, reads the live flying logo instead so reversing direction never jumps.
 */
export function readBrandLogoRect(slot: BrandLogoSlot): LogoRect | null {
  return measureSelector('[data-brand-logo="flight"]') ?? measureSelector(`[data-brand-logo="${slot}"]`);
}

/** Reads the destination logo rect after the target screen mounts. */
export function readTargetLogoRect(slot: BrandLogoSlot): LogoRect | null {
  return measureSelector(`[data-brand-logo="${slot}"]`);
}
