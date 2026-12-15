import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../../auth/AuthProvider";
import { DashboardShell } from "../../components/layout/DashboardShell";
import { Button } from "../../components/ui/Button";
import { ApiError } from "../../lib/api";
import {
  fetchSalesReport,
  formatSalesAmount,
  type SalesDateRange,
  type SalesReport,
} from "../../services/salesAnalyticsApi";
import { RevenueChart, SALES_SERIES, salesDate } from "./RevenueChart";
import "./analytics.css";

type LoadState =
  | { status: "loading" }
  | { status: "ready"; report: SalesReport }
  | { status: "error"; message: string };

function currentIstanbulMonth(): SalesDateRange {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts();
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value;
  const yearMonth = `${part("year")}-${part("month")}`;
  return { from: `${yearMonth}-01`, to: `${yearMonth}-${part("day")}` };
}

export function SalesReportView({ report }: { report: SalesReport }) {
  const { zeroCostLineCount } = report;
  return (
    <>
      <p className="sales-report-range" role="status">
        {salesDate(report.from)}
        {report.from !== report.to && ` to ${salesDate(report.to)}`}
      </p>
      <dl className="sales-totals">
        {SALES_SERIES.map(({ key, label }) => (
          <div className="stat-card" key={key}>
            <dt>{label}</dt>
            <dd>{formatSalesAmount(report.totals[key])}</dd>
          </div>
        ))}
      </dl>
      {zeroCostLineCount > 0 && (
        <p className="sales-report-note">
          Recorded cost is $0 on {zeroCostLineCount.toLocaleString("en-US")}{" "}
          {zeroCostLineCount === 1 ? "order line" : "order lines"} in this range. Zero can be
          intentional. Older checkouts also stored zero when a cost was missing, which can
          overstate profit or understate losses.
        </p>
      )}
      {report.days.length === 0 ? (
        <p className="sales-report-note">No sales in this date range.</p>
      ) : (
        <>
          <RevenueChart report={report} />
          <div className="table-wrap sales-daily-table">
            <table>
              <caption>Daily amounts</caption>
              <thead>
                <tr>
                  <th scope="col">Order date</th>
                  {SALES_SERIES.map(({ key, label }) => <th key={key} scope="col">{label}</th>)}
                </tr>
              </thead>
              <tbody>
                {report.days.map((day) => (
                  <tr key={day.date}>
                    <td><time dateTime={day.date}>{salesDate(day.date)}</time></td>
                    {SALES_SERIES.map(({ key }) => <td key={key}>{formatSalesAmount(day[key])}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

function SalesAnalyticsReport({ userId }: { userId: string }) {
  const [draft, setDraft] = useState(currentIstanbulMonth);
  const [range, setRange] = useState(draft);
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    let active = true;
    void fetchSalesReport(range, userId)
      .then((report) => {
        if (active) setState({ status: "ready", report });
      })
      .catch((error: unknown) => {
        if (active) setState({
          status: "error",
          message: error instanceof ApiError ? error.message : "The sales report could not be loaded.",
        });
      });
    return () => {
      active = false;
    };
  }, [range, userId]);

  function load(nextRange: SalesDateRange) {
    setState({ status: "loading" });
    setRange({ ...nextRange });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    load(draft);
  }

  return (
    <>
      <form className="inline-form sales-date-form" onSubmit={submit}>
        <label>
          From
          <input
            aria-describedby="sales-report-policy"
            type="date"
            required
            min="0001-01-01"
            max={draft.to || "9999-12-31"}
            value={draft.from}
            onChange={(event) => setDraft({ ...draft, from: event.target.value })}
          />
        </label>
        <label>
          To
          <input
            aria-describedby="sales-report-policy"
            type="date"
            required
            min={draft.from || "0001-01-01"}
            max="9999-12-31"
            value={draft.to}
            onChange={(event) => setDraft({ ...draft, to: event.target.value })}
          />
        </label>
        <Button type="submit">Apply date range</Button>
      </form>
      <p className="sales-report-note" id="sales-report-policy">
        Both dates use Istanbul time. Booked product sales exclude cancelled orders, tax and
        delivery fees. Later refunds stay in the original sale totals.
      </p>
      {state.status === "loading" && <p role="status">Loading sales report…</p>}
      {state.status === "error" && (
        <div className="empty">
          <p role="alert">{state.message}</p>
          <Button variant="outline" onClick={() => load(range)}>Try again</Button>
        </div>
      )}
      {state.status === "ready" && <SalesReportView report={state.report} />}
    </>
  );
}

/** Sales Manager landing page. Report access is also enforced by the API. */
export function Analytics() {
  const { user } = useAuth();
  return (
    <DashboardShell eyebrow="Sales performance" title="Revenue overview">
      {user?.role === "Sales Manager" ? (
        <SalesAnalyticsReport key={user.id} userId={user.id} />
      ) : (
        <p>The revenue report is available to sales managers.</p>
      )}
    </DashboardShell>
  );
}
