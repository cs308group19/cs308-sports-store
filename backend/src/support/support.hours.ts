/**
 * SCRUM-47. When the support team is open: parses SUPPORT_SCHEDULE and answers "is it open now?"
 * and "when does it open next?" in SUPPORT_TIMEZONE. No dependencies, so the startup check of the
 * environment can use it too.
 */

export const DEFAULT_SCHEDULE = '1-5 09:00-18:00';
export const DEFAULT_TIMEZONE = 'Europe/Istanbul';

export interface OpeningRange {
  /** ISO weekdays, Monday = 1 and Sunday = 7. */
  firstDay: number;
  lastDay: number;
  /** Minutes after local midnight. Open from `opens` up to, but not including, `closes`. */
  opens: number;
  closes: number;
}

export interface OpeningState {
  isOpenNow: boolean;
  /** The next opening time (ISO 8601, UTC), or null while the team is open. */
  nextOpenAt: string | null;
}

const MINUTES_PER_DAY = 24 * 60;
const RANGE = /^([1-7])(?:-([1-7]))? +(\d{2}):(\d{2})-(\d{2}):(\d{2})$/;

/**
 * `1-5 09:00-18:00`, or several of those separated by `;`, for example
 * `1-5 09:00-12:00;1-5 13:00-18:00;6 10:00-14:00`. A range cannot pass midnight: write one that
 * ends at 24:00 and one that starts at 00:00 on the next day.
 */
export function parseSchedule(text: string): OpeningRange[] {
  const parts = text
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (parts.length === 0) throw invalid(text, 'it names no opening times');
  return parts.map((part) => {
    const match = RANGE.exec(part);
    if (!match) throw invalid(part, 'the format is "1-5 09:00-18:00"');
    const [, first, last, openHour, openMinute, closeHour, closeMinute] = match;
    const firstDay = Number(first);
    const lastDay = last === undefined ? firstDay : Number(last);
    if (lastDay < firstDay) {
      throw invalid(part, 'the first weekday comes after the last one');
    }
    const opens = minutes(part, openHour, openMinute);
    const closes = minutes(part, closeHour, closeMinute);
    if (closes <= opens) {
      throw invalid(part, 'the closing time is not after the opening time');
    }
    return { firstDay, lastDay, opens, closes };
  });
}

function minutes(part: string, hour: string, minute: string): number {
  const total = Number(hour) * 60 + Number(minute);
  if (Number(minute) > 59 || total > MINUTES_PER_DAY) {
    throw invalid(part, 'times run from 00:00 to 24:00');
  }
  return total;
}

function invalid(part: string, why: string) {
  return new Error(`SUPPORT_SCHEDULE: "${part}" is not valid, ${why}.`);
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** What a clock on the wall in the support team's time zone shows. */
interface WallTime {
  year: number;
  month: number;
  day: number;
  /** Minutes after midnight, with the seconds as a fraction. */
  minute: number;
}

export class OpeningHours {
  private readonly ranges: OpeningRange[];
  private readonly format: Intl.DateTimeFormat;

  constructor(schedule: string, timeZone: string) {
    this.ranges = parseSchedule(schedule);
    this.format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
  }

  state(now: Date): OpeningState {
    const wall = this.wallTime(now);
    const today = isoWeekday(wall.year, wall.month, wall.day);
    const isOpenNow = this.rangesOn(today).some(
      (range) => wall.minute >= range.opens && wall.minute < range.closes,
    );
    return {
      isOpenNow,
      nextOpenAt: isOpenNow ? null : this.nextOpening(now, wall),
    };
  }

  /**
   * Midnight at the start of a calendar day (YYYY-MM-DD) in the support time zone, or of the day
   * `later` days after it.
   */
  startOfDay(date: string, later = 0): Date {
    const [year, month, day] = date.split('-').map(Number);
    // Date.UTC carries a day past the end of the month into the next one.
    const target = new Date(Date.UTC(year, month - 1, day + later));
    return this.instant({
      year: target.getUTCFullYear(),
      month: target.getUTCMonth() + 1,
      day: target.getUTCDate(),
      minute: 0,
    });
  }

  /** The first opening after `now`. Every schedule opens at least once in the next seven days. */
  private nextOpening(now: Date, wall: WallTime): string | null {
    for (let ahead = 0; ahead <= 7; ahead++) {
      // Date.UTC carries a day past the end of the month into the next one.
      const date = new Date(
        Date.UTC(wall.year, wall.month - 1, wall.day + ahead),
      );
      const year = date.getUTCFullYear();
      const month = date.getUTCMonth() + 1;
      const day = date.getUTCDate();
      const openings = this.rangesOn(isoWeekday(year, month, day))
        .map((range) => this.instant({ year, month, day, minute: range.opens }))
        .filter((instant) => instant.getTime() > now.getTime())
        .sort((a, b) => a.getTime() - b.getTime());
      if (openings.length > 0) return openings[0].toISOString();
    }
    return null;
  }

  private rangesOn(weekday: number): OpeningRange[] {
    return this.ranges.filter(
      (range) => weekday >= range.firstDay && weekday <= range.lastDay,
    );
  }

  private wallTime(instant: Date): WallTime {
    const parts = Object.fromEntries(
      this.format
        .formatToParts(instant)
        .map((part) => [part.type, Number(part.value)]),
    );
    return {
      year: parts.year,
      month: parts.month,
      day: parts.day,
      minute: parts.hour * 60 + parts.minute + parts.second / 60,
    };
  }

  /** How far the zone's wall clock is ahead of UTC at this instant, in milliseconds. */
  private offset(instant: number): number {
    const wall = this.wallTime(new Date(instant));
    const asUtc =
      Date.UTC(wall.year, wall.month - 1, wall.day) + wall.minute * 60_000;
    return Math.round((asUtc - instant) / 60_000) * 60_000;
  }

  /**
   * The moment the wall clock shows this time. When clocks jump forward over it, the result is the
   * same amount of time after the jump; when it happens twice, the first one.
   */
  private instant(wall: WallTime): Date {
    const asUtc =
      Date.UTC(wall.year, wall.month - 1, wall.day) + wall.minute * 60_000;
    // The offsets on both sides of any clock change near this time.
    const before = this.offset(asUtc - 86_400_000);
    const after = this.offset(asUtc + 86_400_000);
    const exact = [before, after]
      .map((offset) => asUtc - offset)
      .filter((candidate) => candidate + this.offset(candidate) === asUtc)
      .sort((a, b) => a - b);
    return new Date(exact[0] ?? asUtc - before);
  }
}

function isoWeekday(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() || 7;
}
