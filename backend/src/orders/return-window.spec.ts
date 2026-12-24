import {
  daysSincePurchase,
  isWithinReturnWindow,
  istanbulDate,
  RETURN_WINDOW_DAYS,
  returnDeadline,
} from './return-window.js';

/** SCRUM-45. Returns are open for 30 Istanbul days after the purchase date. */
describe('return window', () => {
  // 1 December 2026, 10:00 in Istanbul.
  const bought = new Date('2026-12-01T07:00:00.000Z');

  it('is 30 days long', () => {
    expect(RETURN_WINDOW_DAYS).toBe(30);
  });

  it('closes at 00:00 in Istanbul on the 31st day after the purchase date', () => {
    // 1 January 2027 00:00 in Istanbul.
    expect(returnDeadline(bought).toISOString()).toBe(
      '2026-12-31T21:00:00.000Z',
    );
  });

  it('allows the last minute of day 30 and refuses the first minute of day 31', () => {
    const lastMinuteOfDay30 = new Date('2026-12-31T20:59:00.000Z');
    const firstMinuteOfDay31 = new Date('2026-12-31T21:00:00.000Z');
    expect(isWithinReturnWindow(bought, lastMinuteOfDay30)).toBe(true);
    expect(isWithinReturnWindow(bought, firstMinuteOfDay31)).toBe(false);
    expect(daysSincePurchase(bought, lastMinuteOfDay30)).toBe(30);
    expect(daysSincePurchase(bought, firstMinuteOfDay31)).toBe(31);
  });

  it('uses the Istanbul date of a purchase made late in the evening UTC', () => {
    // 30 November 22:30 UTC is already 1 December in Istanbul.
    const lateEvening = new Date('2026-11-30T22:30:00.000Z');
    expect(istanbulDate(lateEvening)).toBe('2026-12-01');
    expect(returnDeadline(lateEvening)).toEqual(returnDeadline(bought));
  });

  it('counts the day of purchase as day 0', () => {
    expect(
      daysSincePurchase(bought, new Date('2026-12-01T20:59:59.000Z')),
    ).toBe(0);
    expect(
      daysSincePurchase(bought, new Date('2026-12-01T21:00:00.000Z')),
    ).toBe(1);
  });
});
