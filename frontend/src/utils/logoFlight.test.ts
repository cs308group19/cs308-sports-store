import { describe, expect, it } from "vitest";
import {
  AUTH_LOGO_SCALE,
  computeLogoFlight,
  isRectVisible,
  LOGO_FLIGHT_ENTER_MS,
  LOGO_FLIGHT_EXIT_MS,
  logoFlightDuration,
} from "./logoFlight";

describe("isRectVisible", () => {
  it("returns true for a non-zero box inside the viewport", () => {
    expect(isRectVisible({ left: 80, top: 20, width: 106, height: 57 }, 1440, 900)).toBe(true);
  });

  it("returns false for hidden / zero-size elements such as mobile auth-art", () => {
    expect(isRectVisible({ left: 0, top: 0, width: 0, height: 0 }, 390, 844)).toBe(false);
  });

  it("returns false when scrolled completely outside the viewport", () => {
    expect(isRectVisible({ left: 80, top: -80, width: 106, height: 57 }, 1440, 900)).toBe(false);
    expect(isRectVisible({ left: 80, top: 920, width: 106, height: 57 }, 1440, 900)).toBe(false);
  });
});

describe("computeLogoFlight", () => {
  const natural = { width: 200, height: 114 };

  it("maps the header logo (1x) cleanly into the larger auth logo (2x)", () => {
    const from = { left: 80, top: 20, width: 100, height: 57 };
    const to = { left: 260, top: 360, width: 200, height: 114 };
    const flight = computeLogoFlight(from, to, natural);

    // from center = (130, 48.5) -> offset by (-100, -57) = (30, -8.5), scale = 100 / 200 = 0.5
    // to center   = (360, 417)  -> offset by (-100, -57) = (260, 360), scale = 1
    expect(AUTH_LOGO_SCALE).toBe(2);
    expect(flight).toEqual({
      fromTransform: "translate3d(30px, -8.5px, 0) scale(0.5)",
      toTransform: "translate3d(260px, 360px, 0) scale(1)",
    });
  });

  it("reverses cleanly from the auth logo back to the header slot", () => {
    const from = { left: 260, top: 360, width: 200, height: 114 };
    const to = { left: 80, top: 20, width: 100, height: 57 };
    const flight = computeLogoFlight(from, to, natural);

    expect(flight).toEqual({
      fromTransform: "translate3d(260px, 360px, 0) scale(1)",
      toTransform: "translate3d(30px, -8.5px, 0) scale(0.5)",
    });
  });

  it("handles mid-flight interrupted rectangles at an intermediate scale", () => {
    const midAir = { left: 175, top: 190, width: 150, height: 85.5 };
    const to = { left: 80, top: 20, width: 100, height: 57 };
    const flight = computeLogoFlight(midAir, to, natural);

    // midAir center = (250, 232.75) -> offset by (-100, -57) = (150, 175.75), scale = 150 / 200 = 0.75
    expect(flight).toEqual({
      fromTransform: "translate3d(150px, 175.75px, 0) scale(0.75)",
      toTransform: "translate3d(30px, -8.5px, 0) scale(0.5)",
    });
  });

  it("returns null when dimensions are invalid or start and end already coincide", () => {
    const same = { left: 80, top: 20, width: 200, height: 114 };
    expect(computeLogoFlight(same, same, natural)).toBeNull();
    expect(computeLogoFlight({ left: 0, top: 0, width: 0, height: 0 }, same, natural)).toBeNull();
  });
});

describe("logoFlightDuration", () => {
  it("flies faster back to the header than when entering the auth panel", () => {
    expect(logoFlightDuration("auth")).toBe(LOGO_FLIGHT_ENTER_MS);
    expect(logoFlightDuration("header")).toBe(LOGO_FLIGHT_EXIT_MS);
    expect(logoFlightDuration("header")).toBeLessThan(logoFlightDuration("auth"));
  });
});
