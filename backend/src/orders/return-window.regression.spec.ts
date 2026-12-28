import { describe, expect, it } from 'vitest';
import {
  daysSincePurchase,
  isWithinReturnWindow,
  returnDeadline,
} from './return-window.js';

/**
 * SCRUM-59. The 30-day return limit (SCRUM-45) across month, year and leap-year ends, counted in
 * Istanbul calendar days.
 */

/** An instant given as Istanbul wall-clock time (UTC+3 all year). */
const istanbul = (wallClock: string) => new Date(`${wallClock}+03:00`);

describe('30-day return limit', () => {
  it.each([
    // [bought, last moment allowed, first moment refused]
    ['2026-12-01T10:00', '2026-12-31T23:59:59', '2027-01-01T00:00:00'],
    ['2026-01-31T09:00', '2026-03-02T23:59:59', '2026-03-03T00:00:00'],
    ['2028-02-01T12:00', '2028-03-02T23:59:59', '2028-03-03T00:00:00'],
  ])(
    'bought %s: still allowed at %s, refused from %s',
    (bought, lastAllowed, firstRefused) => {
      const purchase = istanbul(bought);
      expect(isWithinReturnWindow(purchase, istanbul(lastAllowed))).toBe(true);
      expect(isWithinReturnWindow(purchase, istanbul(firstRefused))).toBe(
        false,
      );
      expect(returnDeadline(purchase)).toEqual(istanbul(firstRefused));
    },
  );

  it('counts days by the Istanbul calendar, not by 24-hour periods', () => {
    // 23:59 one evening and 00:01 the next morning are two minutes and one day apart.
    const purchase = istanbul('2026-12-10T23:59');
    expect(daysSincePurchase(purchase, istanbul('2026-12-11T00:01'))).toBe(1);
    expect(daysSincePurchase(purchase, istanbul('2027-01-09T12:00'))).toBe(30);
    expect(isWithinReturnWindow(purchase, istanbul('2027-01-09T23:59'))).toBe(
      true,
    );
    expect(isWithinReturnWindow(purchase, istanbul('2027-01-10T00:00'))).toBe(
      false,
    );
  });

  it('allows a return on the day of purchase', () => {
    const purchase = istanbul('2026-12-20T08:00');
    expect(daysSincePurchase(purchase, istanbul('2026-12-20T20:00'))).toBe(0);
    expect(isWithinReturnWindow(purchase, istanbul('2026-12-20T20:00'))).toBe(
      true,
    );
  });
});
