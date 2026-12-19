/**
 * SCRUM-45. How long a delivered product can be returned (course requirement 16: "within 30 days
 * of purchase"). The store's days are Istanbul days, like the invoices and the sales report.
 */
export const RETURN_WINDOW_DAYS = 30;

export const STORE_TIME_ZONE = 'Europe/Istanbul';

/**
 * Turkey has used UTC+3 all year since 2016, so midnight in Istanbul is always 21:00 UTC the day
 * before. Writing it out keeps the deadline independent of the server's and the database's time
 * zone.
 */
const ISTANBUL_OFFSET = '+03:00';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The Istanbul calendar date of an instant, as YYYY-MM-DD. */
export function istanbulDate(instant: Date): string {
  // en-CA writes dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: STORE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

/** Midnight in Istanbul at the start of `date` (YYYY-MM-DD) plus `days` days. */
function istanbulMidnight(date: string, days: number): Date {
  const start = new Date(`${date}T00:00:00${ISTANBUL_OFFSET}`);
  return new Date(start.getTime() + days * DAY_MS);
}

/**
 * The first moment returns are closed: 00:00 in Istanbul, 31 days after the Istanbul date of the
 * purchase. Bought on 1 December, the 30th day after it (31 December) is still allowed and returns
 * close when 1 January starts.
 */
export function returnDeadline(purchasedAt: Date): Date {
  return istanbulMidnight(istanbulDate(purchasedAt), RETURN_WINDOW_DAYS + 1);
}

export function isWithinReturnWindow(purchasedAt: Date, now: Date): boolean {
  return now.getTime() < returnDeadline(purchasedAt).getTime();
}

/** Whole Istanbul days from the purchase date to the date of `now`: 0 on the day of purchase. */
export function daysSincePurchase(purchasedAt: Date, now: Date): number {
  const bought = istanbulMidnight(istanbulDate(purchasedAt), 0).getTime();
  const today = istanbulMidnight(istanbulDate(now), 0).getTime();
  return Math.round((today - bought) / DAY_MS);
}
