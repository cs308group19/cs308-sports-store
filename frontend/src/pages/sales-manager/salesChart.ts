import type { SalesAmounts, SalesReport } from "../../services/salesAnalyticsApi";

/**
 * SCRUM-142. The numbers behind the revenue line chart: one point per day of the chosen range
 * (or per run of days for a range longer than a year),
 * a y scale with round ticks, the line paths and the date labels. Kept apart from the drawing
 * so it can be tested without a browser.
 */

export type SeriesKey = keyof SalesAmounts;

export const SERIES_KEYS: readonly SeriesKey[] = ["revenue", "cost", "profit"];

export interface ChartDay {
  /** First day this point covers (YYYY-MM-DD). */
  date: string;
  /** Last day this point covers: the same as `date` unless long ranges are grouped. */
  end: string;
  /** How many days this point adds up. */
  dayCount: number;
  /** Exact amounts from the API ("0.00" without sales), summed over the point's days, for the tooltip. */
  amounts: SalesAmounts;
  /** The same amounts as numbers, for the scale. */
  values: Record<SeriesKey, number>;
}

const DAY_MS = 86_400_000;

/**
 * At most this many points are drawn. A range up to a (leap) year shows every day; a longer one
 * groups equal runs of days, so year 1 to 9999 is 366 points instead of 3.65 million
 * (PR #90 review).
 */
export const MAX_CHART_POINTS = 366;

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** "12.30", "-0.05" or "1234567890123.45" as whole cents, exactly (no floating point). */
export function amountCents(amount: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!match) return 0n;
  const [, sign, whole, fraction = ""] = match;
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0") || "0");
  return sign ? -cents : cents;
}

/** Whole cents back to the API's "1234.50" form, which formatSalesAmount expects. */
export function centsAmount(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  return `${negative ? "-" : ""}${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`;
}

/** How many days each point adds up: 1 for a range up to MAX_CHART_POINTS days. */
export function daysPerPoint(dayCount: number): number {
  return Math.max(1, Math.ceil(dayCount / MAX_CHART_POINTS));
}

/**
 * The points of the chart, in order: one per day from `from` to `to`, or one per run of
 * daysPerPoint days for a long range, with the amounts of the run added up. The API lists only
 * days with sales; the missing days count as zero, so a line runs through the whole range instead
 * of jumping over quiet days. Never builds more than MAX_CHART_POINTS points.
 */
export function chartDays(report: Pick<SalesReport, "from" | "to" | "days">): ChartDay[] {
  const start = Date.parse(`${report.from}T00:00:00Z`);
  const last = Date.parse(`${report.to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(last) || last < start) return [];
  const dayCount = Math.round((last - start) / DAY_MS) + 1;
  const size = daysPerPoint(dayCount);
  const pointCount = Math.ceil(dayCount / size);

  const sums = Array.from({ length: pointCount }, () => ({ revenue: 0n, cost: 0n, profit: 0n }));
  for (const day of report.days) {
    const ms = Date.parse(`${day.date}T00:00:00Z`);
    if (!Number.isFinite(ms) || ms < start || ms > last) continue;
    const sum = sums[Math.floor(Math.round((ms - start) / DAY_MS) / size)];
    sum.revenue += amountCents(day.revenue);
    sum.cost += amountCents(day.cost);
    sum.profit += amountCents(day.profit);
  }

  return sums.map((sum, index) => {
    const first = start + index * size * DAY_MS;
    const lastOfPoint = Math.min(last, first + (size - 1) * DAY_MS);
    const amounts = {
      revenue: centsAmount(sum.revenue),
      cost: centsAmount(sum.cost),
      profit: centsAmount(sum.profit),
    };
    return {
      date: isoDay(first),
      end: isoDay(lastOfPoint),
      dayCount: Math.round((lastOfPoint - first) / DAY_MS) + 1,
      amounts,
      values: {
        revenue: Number(amounts.revenue),
        cost: Number(amounts.cost),
        profit: Number(amounts.profit),
      },
    };
  });
}

/** A round step (1, 2, 2.5 or 5 times a power of ten) that splits `span` into about `count` parts. */
function niceStep(span: number, count: number): number {
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const fraction = raw / power;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * power;
}

/**
 * Round ticks from just below the lowest value to just above the highest. Zero is always one of
 * them, so a loss (negative profit) sits visibly under the zero line.
 */
export function valueTicks(values: readonly number[], count = 4): number[] {
  // reduce, not Math.min(...values): a range of many years has over 100,000 values, more than
  // a function call can take as arguments (PR #90 review).
  const low = values.reduce((min, value) => (Number.isFinite(value) && value < min ? value : min), 0);
  const high = values.reduce((max, value) => (Number.isFinite(value) && value > max ? value : max), 0);
  if (low === high) return [0, 1];
  // Amounts are whole cents, so a step below one cent would print the same amount twice.
  const step = Math.max(0.01, niceStep(high - low, count));
  const first = Math.floor(low / step) * step;
  const last = Math.ceil(high / step) * step;
  const ticks: number[] = [];
  for (let tick = first; tick <= last + step / 2; tick += step) {
    const cents = Math.round(tick * 100) / 100;
    if (ticks[ticks.length - 1] !== cents) ticks.push(cents);
  }
  return ticks;
}

export interface ChartFrame {
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface ChartScale {
  x: (index: number) => number;
  y: (value: number) => number;
  ticks: number[];
}

export function chartScale(days: readonly ChartDay[], frame: ChartFrame): ChartScale {
  const ticks = valueTicks(days.flatMap((day) => SERIES_KEYS.map((key) => day.values[key])));
  const low = ticks[0];
  const high = ticks[ticks.length - 1];
  const plotWidth = frame.width - frame.left - frame.right;
  const plotHeight = frame.height - frame.top - frame.bottom;
  return {
    ticks,
    // One day sits in the middle; more days spread from edge to edge.
    x: (index) =>
      days.length <= 1
        ? frame.left + plotWidth / 2
        : frame.left + (index / (days.length - 1)) * plotWidth,
    y: (value) => frame.top + ((high - value) / (high - low)) * plotHeight,
  };
}

/** The SVG path of one series: "M x y L x y …", rounded to tenths of a pixel. */
export function linePath(days: readonly ChartDay[], key: SeriesKey, scale: ChartScale): string {
  return days
    .map((day, index) => {
      const x = scale.x(index).toFixed(1);
      const y = scale.y(day.values[key]).toFixed(1);
      return `${index === 0 ? "M" : "L"}${x} ${y}`;
    })
    .join(" ");
}

/** Which days get a date under the axis: the first, the last and evenly spaced ones between. */
export function dateLabelIndexes(dayCount: number, maxLabels = 6): number[] {
  if (dayCount <= 0) return [];
  if (dayCount <= maxLabels) return Array.from({ length: dayCount }, (_, index) => index);
  const step = (dayCount - 1) / (maxLabels - 1);
  return [...new Set(Array.from({ length: maxLabels }, (_, index) => Math.round(index * step)))];
}

/** The day nearest to a pointer at `x`, for the crosshair. */
export function nearestDay(x: number, dayCount: number, scale: Pick<ChartScale, "x">): number {
  if (dayCount <= 1) return 0;
  const first = scale.x(0);
  const last = scale.x(dayCount - 1);
  const ratio = (x - first) / (last - first);
  return Math.min(dayCount - 1, Math.max(0, Math.round(ratio * (dayCount - 1))));
}

/**
 * Y positions for the labels at the right end of the lines, moved apart so they never overlap.
 * Keeps the series order of `wanted` in the result.
 */
export function spreadLabels(
  wanted: readonly number[],
  gap: number,
  min: number,
  max: number,
): number[] {
  const order = wanted.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < order.length; i++) {
    order[i].y = Math.max(order[i].y, order[i - 1].y + gap);
  }
  const overflow = order.length ? order[order.length - 1].y - max : 0;
  if (overflow > 0) for (const label of order) label.y -= overflow;
  for (let i = 0; i < order.length; i++) {
    order[i].y = Math.max(order[i].y, min + i * gap);
  }
  const result: number[] = [];
  for (const { y, index } of order) result[index] = y;
  return result;
}
