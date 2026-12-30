import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { formatSalesAmount, type SalesReport } from "../../services/salesAnalyticsApi";
import {
  chartDays,
  chartScale,
  dateLabelIndexes,
  linePath,
  nearestDay,
  spreadLabels,
  type ChartFrame,
} from "./salesChart";

export const SALES_SERIES = [
  { key: "revenue", label: "Revenue" },
  { key: "cost", label: "Product cost" },
  { key: "profit", label: "Profit / loss" },
] as const;

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const axisDateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export const salesDate = (isoDate: string) => dateFormatter.format(new Date(isoDate));
const monthYearFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const yearFormatter = new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: "UTC" });

/**
 * A date under the axis, as precise as the range needs: "Dec 5" up to about three months,
 * "Dec 2026" up to three years, then "2026" (PR #90 review: long ranges).
 */
export function axisDate(isoDate: string, rangeDays = 1): string {
  const date = new Date(isoDate);
  if (rangeDays > 3 * 366) return yearFormatter.format(date);
  if (rangeDays > 92) return monthYearFormatter.format(date);
  return axisDateFormatter.format(date);
}

/** The tooltip title: one day, or the first and last day a grouped point adds up. */
export function pointTitle(point: { date: string; end: string }): string {
  return point.date === point.end ? salesDate(point.date) : `${salesDate(point.date)} – ${salesDate(point.end)}`;
}

const axisAmount = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** Width used before the chart is measured (and in tests, which have no layout). */
export const DEFAULT_CHART_WIDTH = 720;
const CHART_HEIGHT = 280;
const MIN_CHART_WIDTH = 200;
/** Below this width the line-end labels are dropped and the legend alone names the lines. */
const END_LABEL_MIN_WIDTH = 520;
/** Matches .sales-tooltip's width in analytics.css. */
const TOOLTIP_WIDTH = 200;
const TOOLTIP_GAP = 12;

/**
 * The x of a pointer in the chart's own coordinates. On a phone narrower than the chart's minimum
 * width the SVG is scaled down, so screen pixels and chart units differ (PR #90 review).
 */
export function pointerChartX(clientX: number, box: { left: number; width: number }, chartWidth: number): number {
  if (box.width <= 0) return 0;
  return ((clientX - box.left) * chartWidth) / box.width;
}

/**
 * A finger that lifts also "leaves" the chart. Only a mouse leaving hides the tooltip, so the day
 * that was tapped stays shown (PR #90 review).
 */
export function hidesOnLeave(pointerType: string): boolean {
  return pointerType === "mouse";
}

/**
 * Left edge of the tooltip: beside the crosshair, on the side with room, never past the chart's
 * edges (a narrow phone chart has room on neither side, so it is pinned inside).
 */
export function tooltipPosition(x: number, chartWidth: number): number {
  const right = x + TOOLTIP_GAP;
  const left = x - TOOLTIP_GAP - TOOLTIP_WIDTH;
  const wanted = right + TOOLTIP_WIDTH <= chartWidth ? right : left;
  return Math.min(Math.max(0, wanted), Math.max(0, chartWidth - TOOLTIP_WIDTH));
}

/**
 * SCRUM-142. Revenue, product cost and profit or loss per day as three lines on one axis, with a
 * legend, names at the line ends, and a crosshair whose tooltip lists the exact amounts of the
 * day under the pointer (or the day picked with the arrow keys).
 */
export function RevenueChart({ report }: { report: SalesReport }) {
  const days = useMemo(() => chartDays(report), [report]);
  const rangeDays = days.reduce((total, point) => total + point.dayCount, 0);
  const grouped = days.length > 0 && days[0].dayCount > 1;
  const box = useRef<HTMLDivElement>(null);
  /** Width of the box the chart sits in, in screen pixels. */
  const [available, setAvailable] = useState(DEFAULT_CHART_WIDTH);
  /** Width the chart is drawn at; below 200 px it is drawn at 200 and scaled down to fit. */
  const width = Math.max(MIN_CHART_WIDTH, available);
  const [active, setActive] = useState<number | null>(null);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      setAvailable(Math.round(entry.contentRect.width) || DEFAULT_CHART_WIDTH);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const endLabels = width >= END_LABEL_MIN_WIDTH;
  const frame: ChartFrame = {
    width,
    height: CHART_HEIGHT,
    left: 60,
    right: endLabels ? 108 : 16,
    top: 14,
    bottom: 34,
  };
  const scale = chartScale(days, frame);
  const last = days.length - 1;
  const shown = active === null ? null : Math.min(active, last);
  const single = days.length === 1;
  const labelYs = spreadLabels(
    SALES_SERIES.map(({ key }) => scale.y(days[last]?.values[key] ?? 0)),
    16,
    frame.top + 6,
    frame.height - frame.bottom,
  );

  function point(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    setActive(nearestDay(pointerChartX(event.clientX, rect, width), days.length, scale));
  }

  function step(event: KeyboardEvent<SVGSVGElement>) {
    const moves: Record<string, (current: number) => number> = {
      ArrowLeft: (current) => current - 1,
      ArrowRight: (current) => current + 1,
      Home: () => 0,
      End: () => last,
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    setActive((current) => Math.min(last, Math.max(0, move(current ?? last))));
  }

  if (days.length === 0) return null;
  const tooltipLeft = shown === null ? 0 : scale.x(shown);

  return (
    <section className="sales-chart-panel" aria-label="Daily sales chart">
      <h2>Daily sales</h2>
      <ul className="sales-chart-legend">
        {SALES_SERIES.map(({ key, label }) => (
          <li key={key}>
            <span className={`sales-swatch sales-series-${key}`} aria-hidden="true" />
            {label}
          </li>
        ))}
      </ul>
      <div className="sales-chart" ref={box}>
        <svg
          width={width}
          height={CHART_HEIGHT}
          viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
          role="img"
          tabIndex={0}
          aria-label={`Line chart of revenue, product cost and profit or loss per day, ${salesDate(
            report.from,
          )} to ${salesDate(report.to)}.${
            grouped ? ` Each point adds up ${days[0].dayCount} days.` : ""
          } Use the arrow keys to read each point. Exact values are also in the daily amounts table.`}
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={(event) => {
            if (hidesOnLeave(event.pointerType)) setActive(null);
          }}
          onKeyDown={step}
          onFocus={() => setActive((current) => current ?? last)}
          onBlur={() => setActive(null)}
        >
          <g className="sales-chart-grid">
            {scale.ticks.map((tick) => (
              <g key={tick}>
                <line
                  className={tick === 0 ? "sales-chart-zero" : undefined}
                  x1={frame.left}
                  x2={width - frame.right}
                  y1={scale.y(tick)}
                  y2={scale.y(tick)}
                />
                <text x={frame.left - 8} y={scale.y(tick)} textAnchor="end" dominantBaseline="middle">
                  {axisAmount.format(tick)}
                </text>
              </g>
            ))}
            {dateLabelIndexes(days.length, width < 480 ? 3 : 6).map((index) => (
              <text
                key={days[index].date}
                x={scale.x(index)}
                y={CHART_HEIGHT - 10}
                textAnchor={
                  days.length === 1 ? "middle" : index === 0 ? "start" : index === last ? "end" : "middle"
                }
              >
                {axisDate(days[index].date, rangeDays)}
              </text>
            ))}
          </g>
          {shown !== null && (
            <line
              className="sales-chart-crosshair"
              x1={tooltipLeft}
              x2={tooltipLeft}
              y1={frame.top}
              y2={CHART_HEIGHT - frame.bottom}
            />
          )}
          {SALES_SERIES.map(({ key }) => (
            <path key={key} className={`sales-line sales-line-${key}`} d={linePath(days, key, scale)} />
          ))}
          {(single || shown !== null) &&
            SALES_SERIES.map(({ key }) => {
              const index = shown ?? 0;
              return (
                <circle
                  key={key}
                  className={`sales-marker sales-marker-${key}`}
                  cx={scale.x(index)}
                  cy={scale.y(days[index].values[key])}
                  r={4}
                />
              );
            })}
          {endLabels &&
            SALES_SERIES.map(({ key, label }, index) => (
              <text
                key={key}
                className="sales-end-label"
                x={scale.x(last) + 10}
                y={labelYs[index]}
                dominantBaseline="middle"
              >
                {label}
              </text>
            ))}
        </svg>
        {shown !== null && (
          <div
            className="sales-tooltip"
            style={{
              // Screen pixels: the crosshair's x scaled like the chart, kept inside the box.
              left: `${tooltipPosition((tooltipLeft * Math.min(available, width)) / width, Math.min(available, width))}px`,
            }}
            role="status"
            aria-live="polite"
          >
            <b>{pointTitle(days[shown])}</b>
            <dl>
              {SALES_SERIES.map(({ key, label }) => (
                <div key={key}>
                  <dt>
                    <span className={`sales-swatch sales-series-${key}`} aria-hidden="true" />
                    {label}
                  </dt>
                  <dd>{formatSalesAmount(days[shown].amounts[key])}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </div>
      {grouped && (
        <p className="sales-chart-note">
          This range is long, so each point adds up {days[0].dayCount} days. Hover a point for its dates
          and totals.
        </p>
      )}
    </section>
  );
}
