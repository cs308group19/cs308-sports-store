import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SalesReport } from "../../services/salesAnalyticsApi";
import { SalesReportView } from "./Analytics";

vi.mock("../../auth/AuthProvider", () => ({ useAuth: vi.fn() }));
vi.mock("../../lib/api", () => ({ apiFetch: vi.fn() }));

const report: SalesReport = {
  from: "2024-02-29",
  to: "2024-02-29",
  totals: { revenue: "72.56", cost: "25.54", profit: "47.02" },
  zeroCostLineCount: 0,
  days: [{ date: "2024-02-29", revenue: "72.56", cost: "25.54", profit: "47.02" }],
};

describe("Sales report zero costs", () => {
  it.each([
    [1, "1 order line"],
    [2, "2 order lines"],
  ])("discloses potential overstatement for %d zero-cost lines and shows recorded profit", (zeroCostLineCount, label) => {
    const html = renderToStaticMarkup(
      createElement(SalesReportView, { report: { ...report, zeroCostLineCount } }),
    );

    expect(html).toContain(`Recorded cost is $0 on ${label} in this range`);
    expect(html).toContain("Zero can be intentional.");
    expect(html).toContain("overstate profit or understate losses.");
    expect(html).toContain("<dd>$47.02</dd>");
  });

  it("omits the disclosure for ranges without zero-cost lines", () => {
    const html = renderToStaticMarkup(createElement(SalesReportView, { report }));

    expect(html).not.toContain("overstate profit or understate losses.");
  });
});
