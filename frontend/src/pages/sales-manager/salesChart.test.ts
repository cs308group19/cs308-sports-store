import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SalesReport } from "../../services/salesAnalyticsApi";
import { RevenueChart, tooltipPosition } from "./RevenueChart";
import {
  chartDays,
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
