import type { SalesReport } from "../../services/salesAnalyticsApi";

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

export const salesDate = (isoDate: string) => dateFormatter.format(new Date(isoDate));

const dayMillis = 86_400_000;
const dayIndex = (isoDate: string) => Date.parse(isoDate) / dayMillis;
const axisAmount = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 2,
});

export function RevenueChart({ report }: { report: SalesReport }) {
  const firstDay = dayIndex(report.from);
  const dayCount = dayIndex(report.to) - firstDay + 1;
  let minimum = 0;
  let maximum = 0;
  for (const day of report.days) {
    for (const { key } of SALES_SERIES) {
      minimum = Math.min(minimum, Number(day[key]));
      maximum = Math.max(maximum, Number(day[key]));
    }
  }
  const plotMaximum = maximum || (minimum === 0 ? 1 : 0);
  const height = plotMaximum - minimum;
  const topPercent = (value: number) => ((plotMaximum - value) / height) * 100;
  const ticks = plotMaximum === 0 ? [0] : [plotMaximum, 0];
  if (minimum < 0) ticks.push(minimum);

  return (
    <section className="sales-chart-panel" aria-label="Daily sales chart">
      <h2>Daily sales</h2>
      <ul className="sales-chart-legend" aria-hidden="true">
        {SALES_SERIES.map(({ key, label }) => (
          <li key={key}>
            <span className={`sales-series-${key}`} />
            {label}
          </li>
        ))}
      </ul>
      <div
        className="sales-chart"
        role="img"
        aria-label="Revenue, cost and profit or loss by order date. Exact values are listed in the daily amounts table."
      >
        <div className="sales-chart-plot">
          {ticks.map((value) => (
            <div
              key={value}
              className={`sales-chart-tick${value === 0 ? " sales-chart-zero" : ""}`}
              style={{ top: `${topPercent(value)}%` }}
            >
              <span>{axisAmount.format(value)}</span>
            </div>
          ))}
          {report.days.map((day) => (
            <div
              key={day.date}
              className="sales-chart-day"
              style={{
                left: `${((dayIndex(day.date) - firstDay + 0.5) / dayCount) * 100}%`,
                width: `min(${90 / dayCount}%, 56px)`,
              }}
            >
              {SALES_SERIES.map(({ key }) => {
                const value = Number(day[key]);
                return (
                  <div className="sales-chart-column" key={key}>
                    <span
                      className={`sales-series-${key}`}
                      style={{
                        top: `${topPercent(Math.max(value, 0))}%`,
                        height: `${(Math.abs(value) / height) * 100}%`,
                      }}
                    />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="sales-chart-dates">
          <time dateTime={report.from}>{salesDate(report.from)}</time>
          {dayCount > 1 && <time dateTime={report.to}>{salesDate(report.to)}</time>}
        </div>
      </div>
    </section>
  );
}
