import type { SalesAmounts, SalesReport } from "../../services/salesAnalyticsApi";

/**
 * SCRUM-142. The numbers behind the revenue line chart: one point per day of the chosen range,
 * a y scale with round ticks, the line paths and the date labels. Kept apart from the drawing
 * so it can be tested without a browser.
 */

export type SeriesKey = keyof SalesAmounts;

export const SERIES_KEYS: readonly SeriesKey[] = ["revenue", "cost", "profit"];

export interface ChartDay {
  date: string;
  /** Exact amounts from the API ("0.00" on a day without sales), for the tooltip. */
  amounts: SalesAmounts;
  /** The same amounts as numbers, for the scale. */
  values: Record<SeriesKey, number>;
}

const DAY_MS = 86_400_000;
const ZERO: SalesAmounts = { revenue: "0.00", cost: "0.00", profit: "0.00" };

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Every day from `from` to `to`, in order. The API lists only days with sales; the missing days
 * are zero, so a line runs through the whole range instead of jumping over quiet days.
 */
export function chartDays(report: Pick<SalesReport, "from" | "to" | "days">): ChartDay[] {
  const start = Date.parse(`${report.from}T00:00:00Z`);
  const end = Date.parse(`${report.to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return [];
  const byDate = new Map(report.days.map((day) => [day.date, day]));
  const days: ChartDay[] = [];
  for (let ms = start; ms <= end; ms += DAY_MS) {
    const date = isoDay(ms);
    const found = byDate.get(date);
    const amounts = found
      ? { revenue: found.revenue, cost: found.cost, profit: found.profit }
      : ZERO;
    days.push({
      date,
      amounts,
      values: {
        revenue: Number(amounts.revenue),
        cost: Number(amounts.cost),
        profit: Number(amounts.profit),
      },
    });
  }
  return days;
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
