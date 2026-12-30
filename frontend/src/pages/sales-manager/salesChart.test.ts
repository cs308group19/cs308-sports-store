import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SalesReport } from "../../services/salesAnalyticsApi";
import { axisDate, hidesOnLeave, pointerChartX, pointTitle, RevenueChart, tooltipPosition } from "./RevenueChart";
import {
  amountCents,
  centsAmount,
  chartDays,
  daysPerPoint,
  MAX_CHART_POINTS,
  chartScale,
  dateLabelIndexes,
  linePath,
  nearestDay,
  spreadLabels,
  valueTicks,
} from "./salesChart";

/** SCRUM-142. The revenue line chart. */

const report: SalesReport = {
  from: "2026-12-01",
  to: "2026-12-04",
  totals: { revenue: "300.00", cost: "180.00", profit: "120.00" },
  zeroCostLineCount: 0,
  days: [
    { date: "2026-12-01", revenue: "100.00", cost: "60.00", profit: "40.00" },
    { date: "2026-12-03", revenue: "200.00", cost: "120.00", profit: "80.00" },
  ],
};
const frame = { width: 700, height: 280, left: 60, right: 40, top: 20, bottom: 40 };

describe("chartDays", () => {
  it("has one point per day of the range, with zero on days without sales", () => {
    const days = chartDays(report);

    expect(days.map((day) => day.date)).toEqual([
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
    ]);
    expect(days[1].amounts).toEqual({ revenue: "0.00", cost: "0.00", profit: "0.00" });
    expect(days[2].values).toEqual({ revenue: 200, cost: 120, profit: 80 });
  });

  it("crosses month and year ends", () => {
    const days = chartDays({ from: "2026-12-30", to: "2027-01-02", days: [] });
    expect(days.map((day) => day.date)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });

  it("is empty for an invalid range", () => {
    expect(chartDays({ from: "2026-12-05", to: "2026-12-01", days: [] })).toEqual([]);
  });
});

describe("valueTicks", () => {
  it("starts at zero and ends at a round number above the highest value", () => {
    expect(valueTicks([0, 37, 182])).toEqual([0, 50, 100, 150, 200]);
  });

  it("goes below zero when there is a loss", () => {
    const ticks = valueTicks([-45, 120]);
    expect(ticks[0]).toBeLessThanOrEqual(-45);
    expect(ticks).toContain(0);
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(120);
  });

  it("still has a scale when every value is zero", () => {
    expect(valueTicks([0, 0, 0])).toEqual([0, 1]);
  });
});

describe("chartScale and linePath", () => {
  it("spreads the days from edge to edge and puts higher values higher", () => {
    const days = chartDays(report);
    const scale = chartScale(days, frame);

    expect(scale.x(0)).toBe(60);
    expect(scale.x(3)).toBe(660);
    expect(scale.y(200)).toBeLessThan(scale.y(0));
    expect(scale.y(scale.ticks[0])).toBe(240);
  });

  it("draws one path point per day", () => {
    const days = chartDays(report);
    const path = linePath(days, "revenue", chartScale(days, frame));

    expect(path.startsWith("M60.0 ")).toBe(true);
    expect(path.match(/[ML]/g)).toHaveLength(4);
  });

  it("puts a single day in the middle", () => {
    const days = chartDays({ ...report, to: "2026-12-01" });
    expect(chartScale(days, frame).x(0)).toBe(360);
  });
});

describe("crosshair and labels", () => {
  it("finds the day nearest to the pointer", () => {
    const scale = chartScale(chartDays(report), frame);
    expect(nearestDay(60, 4, scale)).toBe(0);
    expect(nearestDay(270, 4, scale)).toBe(1);
    expect(nearestDay(9999, 4, scale)).toBe(3);
    expect(nearestDay(-50, 4, scale)).toBe(0);
  });

  it("labels the first, the last and evenly spaced dates", () => {
    expect(dateLabelIndexes(3)).toEqual([0, 1, 2]);
    expect(dateLabelIndexes(31, 6)).toEqual([0, 6, 12, 18, 24, 30]);
    expect(dateLabelIndexes(0)).toEqual([]);
  });

  it("moves line-end labels apart so they do not overlap", () => {
    const ys = spreadLabels([100, 104, 200], 16, 0, 300);
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(16);
    expect(ys[2]).toBe(200);
  });

  it("keeps line-end labels inside the chart", () => {
    const ys = spreadLabels([295, 298, 300], 16, 0, 300);
    expect(Math.max(...ys)).toBeLessThanOrEqual(300);
    expect([...ys].sort((a, b) => a - b)[1] - Math.min(...ys)).toBeGreaterThanOrEqual(16);
  });
});

describe("RevenueChart", () => {
  it("draws three lines with a legend and line-end names", () => {
    const html = renderToStaticMarkup(createElement(RevenueChart, { report }));

    expect(html.match(/<path class="sales-line /g)).toHaveLength(3);
    for (const label of ["Revenue", "Product cost", "Profit / loss"]) {
      expect(html.split(label).length - 1).toBeGreaterThanOrEqual(2);
    }
    expect(html).toContain('role="img"');
    expect(html).toContain("daily amounts table");
    expect(html).not.toContain("sales-chart-day");
  });

  it("marks the point of a one-day range so it is visible", () => {
    const html = renderToStaticMarkup(
      createElement(RevenueChart, { report: { ...report, to: "2026-12-01" } }),
    );
    expect(html.match(/<circle class="sales-marker /g)).toHaveLength(3);
  });

  it("shows round amounts on the axis", () => {
    const html = renderToStaticMarkup(createElement(RevenueChart, { report }));
    expect(html).toContain(">$0<");
    expect(html).toContain(">$200<");
  });
});

describe("tooltipPosition", () => {
  it("sits right of the crosshair when there is room", () => {
    expect(tooltipPosition(100, 720)).toBe(112);
  });

  it("moves left of the crosshair near the right edge", () => {
    expect(tooltipPosition(650, 720)).toBe(438);
  });

  it("stays inside a narrow phone chart", () => {
    const left = tooltipPosition(170, 330);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(left + 200).toBeLessThanOrEqual(330);
  });
});

/** PR #90 review: the four bugs Rayen and Baran found. */
describe("review regressions", () => {
  it("handles 200,000 values without spreading them into Math.min or Math.max", () => {
    const values = Array.from({ length: 200_000 }, (_, index) => (index % 7) * 10 - 20);
    const ticks = valueTicks(values);
    expect(ticks[0]).toBeLessThanOrEqual(-20);
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(40);
  });

  it("draws a range that starts in 1900 without crashing", () => {
    const days = chartDays({ from: "1900-01-01", to: "2024-03-01", days: [] });
    // 45,351 days, grouped into at most 366 points (see "long ranges" below).
    expect(days.length).toBeLessThanOrEqual(366);
    expect(days.reduce((total, point) => total + point.dayCount, 0)).toBe(45_351);
    expect(() => chartScale(days, frame)).not.toThrow();
    expect(() => renderToStaticMarkup(createElement(RevenueChart, { report: { ...report, from: "1900-01-01", to: "2024-03-01" } }))).not.toThrow();
  });

  it("never repeats an amount on the axis, even for a $0.01 day", () => {
    expect(valueTicks([0, 0.01])).toEqual([0, 0.01]);
    const ticks = valueTicks([0, 0.03, 0.02]);
    expect(new Set(ticks).size).toBe(ticks.length);
    expect(ticks.every((tick) => Number.isInteger(Math.round(tick * 1e6) / 1e4))).toBe(true);
  });

  it("reads the pointer in chart units when a phone shows the chart scaled down", () => {
    // Drawn 280 wide, shown 240 wide: the right edge of the box is x = 280 in the chart.
    expect(pointerChartX(10 + 240, { left: 10, width: 240 }, 280)).toBe(280);
    expect(pointerChartX(10, { left: 10, width: 240 }, 280)).toBe(0);
    expect(pointerChartX(50, { left: 10, width: 0 }, 280)).toBe(0);
  });

  it("picks the last day when the last point is touched on a 320 px phone", () => {
    const days = chartDays({ from: "2024-02-01", to: "2024-03-01", days: [] });
    const narrow = { width: 280, height: 280, left: 60, right: 16, top: 14, bottom: 34 };
    const scale = chartScale(days, narrow);
    // The last point sits at x = 264 in the chart; on a 240 px wide box that is 264 * 240 / 280.
    const shownAt = 10 + (264 * 240) / 280;
    const index = nearestDay(pointerChartX(shownAt, { left: 10, width: 240 }, 280), days.length, scale);
    expect(days[index].date).toBe("2024-03-01");
  });

  it("keeps a tapped day shown when the finger lifts, and hides it when a mouse leaves", () => {
    expect(hidesOnLeave("mouse")).toBe(true);
    expect(hidesOnLeave("touch")).toBe(false);
    expect(hidesOnLeave("pen")).toBe(false);
  });
});

/** PR #90 follow-up review (Baran): very long ranges and very large amounts. */
describe("long ranges", () => {
  it("draws year 1 to 9999 as at most 366 points, quickly", () => {
    const started = Date.now();
    const points = chartDays({ from: "0001-01-01", to: "9999-12-31", days: [] });

    expect(points.length).toBeLessThanOrEqual(MAX_CHART_POINTS);
    expect(points[0].date).toBe("0001-01-01");
    expect(points[points.length - 1].end).toBe("9999-12-31");
    expect(points.reduce((total, point) => total + point.dayCount, 0)).toBe(3_652_059);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("keeps one point per day up to 366 days, and groups from 367", () => {
    const leapYear = chartDays({ from: "2024-01-01", to: "2024-12-31", days: [] });
    expect(leapYear).toHaveLength(366);
    expect(leapYear.every((point) => point.dayCount === 1 && point.date === point.end)).toBe(true);

    const longer = chartDays({ from: "2024-01-01", to: "2025-01-01", days: [] });
    expect(daysPerPoint(367)).toBe(2);
    expect(longer).toHaveLength(184);
    expect(longer[0]).toMatchObject({ date: "2024-01-01", end: "2024-01-02", dayCount: 2 });
    expect(longer[183]).toMatchObject({ date: "2025-01-01", end: "2025-01-01", dayCount: 1 });
  });

  it("adds up the days of a grouped point exactly, losses included", () => {
    const points = chartDays({
      from: "2024-01-01",
      to: "2025-01-01",
      days: [
        { date: "2024-01-01", revenue: "999999999999.99", cost: "0.01", profit: "999999999999.98" },
        { date: "2024-01-02", revenue: "999999999999.99", cost: "1000000000000.00", profit: "-0.01" },
        { date: "2024-01-03", revenue: "10.00", cost: "12.50", profit: "-2.50" },
      ],
    });

    expect(points[0].amounts).toEqual({
      revenue: "1999999999999.98",
      cost: "1000000000000.01",
      profit: "999999999999.97",
    });
    expect(points[1].amounts).toEqual({ revenue: "10.00", cost: "12.50", profit: "-2.50" });
    expect(points[2].amounts).toEqual({ revenue: "0.00", cost: "0.00", profit: "0.00" });
  });

  it("ignores sales outside the chosen range", () => {
    const [point] = chartDays({
      from: "2024-05-01",
      to: "2024-05-01",
      days: [{ date: "2024-04-30", revenue: "5.00", cost: "1.00", profit: "4.00" }],
    });
    expect(point.amounts.revenue).toBe("0.00");
  });

  it("reads and writes amounts in whole cents without rounding errors", () => {
    expect(amountCents("0.10") + amountCents("0.20")).toBe(30n);
    expect(amountCents("-0.05")).toBe(-5n);
    expect(amountCents("7")).toBe(700n);
    expect(centsAmount(-5n)).toBe("-0.05");
    expect(centsAmount(123456789012345n)).toBe("1234567890123.45");
  });

  it("titles a grouped point with its first and last day", () => {
    expect(pointTitle({ date: "2024-02-01", end: "2024-02-01" })).toBe("Feb 1, 2024");
    expect(pointTitle({ date: "0001-01-01", end: "0028-04-28" })).toBe("Jan 1, 1 – Apr 28, 28");
  });

  it("makes axis dates less precise as the range gets longer", () => {
    expect(axisDate("2024-02-05", 30)).toBe("Feb 5");
    expect(axisDate("2024-02-05", 400)).toBe("Feb 2024");
    expect(axisDate("2024-02-05", 5000)).toBe("2024");
  });

  it("says when each point adds up several days", () => {
    const html = renderToStaticMarkup(
      createElement(RevenueChart, { report: { ...report, from: "0001-01-01", to: "9999-12-31" } }),
    );
    expect(html).toContain("each point adds up 9979 days");
    expect(html).toContain("Each point adds up 9979 days.");
    expect(renderToStaticMarkup(createElement(RevenueChart, { report }))).not.toContain("adds up");
  });
});
