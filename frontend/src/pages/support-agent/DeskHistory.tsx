import { StatusChip } from "../../components/support/StatusChip";
import { Button } from "../../components/ui/Button";
import { Skeleton } from "../../components/ui/Skeleton";
import type { SupportStatus } from "../../services/supportApi";
import { hasFilters, MAX_HISTORY_SEARCH, pageCount, rangeLabel } from "../../utils/supportHistory";
import { requestDate } from "../../utils/supportList";
import { STATUS_LABELS } from "../../utils/supportView";
import type { SupportHistoryState } from "./useSupportHistory";
import type { SupportDeskState } from "./useSupportDesk";

const STATUSES = Object.entries(STATUS_LABELS) as [SupportStatus, string][];

function Filters({ history }: { history: SupportHistoryState }) {
  const { filters, filter } = history;
  return (
    <form className="desk-filters" role="search" onSubmit={(event) => event.preventDefault()}>
      <label className="wide">
        Name or email
        <input
          type="search"
          value={filters.q}
          maxLength={MAX_HISTORY_SEARCH}
          placeholder="Search customers and guests"
          onChange={(event) => filter({ q: event.target.value })}
        />
      </label>
      <label>
        Status
        <select
          value={filters.status}
          onChange={(event) => filter({ status: event.target.value as SupportStatus | "" })}
        >
          <option value="">All</option>
          {STATUSES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Agent
        <select
          value={filters.agentId}
          onChange={(event) => filter({ agentId: event.target.value })}
        >
          <option value="">Anyone</option>
          {history.agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Created from
        <input
          type="date"
          value={filters.from}
          onChange={(event) => filter({ from: event.target.value })}
        />
      </label>
      <label>
        Created to
        <input
          type="date"
          value={filters.to}
          onChange={(event) => filter({ to: event.target.value })}
        />
      </label>
      {history.problem && (
        <p className="support-error wide" role="alert">
          {history.problem}
        </p>
      )}
      {hasFilters(filters) && (
        <button type="button" className="desk-clear wide" onClick={history.clear}>
          Clear filters
        </button>
      )}
    </form>
  );
}

/** SCRUM-116. Every request, filtered, 25 a page. Opening one shows it beside the list. */
export function DeskHistory({
  desk,
  history,
}: {
  desk: SupportDeskState;
  history: SupportHistoryState;
}) {
  const { result, error, loading } = history;
  const pages = result ? pageCount(result.total, result.pageSize) : 1;

  return (
    <>
      <Filters history={history} />
      {error && (
        <div className="desk-empty" role="alert">
          <p>{error}</p>
          <Button variant="outline" onClick={history.retry}>
            Try again
          </Button>
        </div>
      )}
      {!result ? (
        !error && (
          <div className="table-skeleton">
            <span className="sr-only" role="status">
              Loading the history
            </span>
            {[0, 1, 2].map((row) => (
              <Skeleton key={row} style={{ height: 64 }} />
            ))}
          </div>
        )
      ) : (
        <>
          <p className="desk-count" role="status">
            {rangeLabel(result.total, result.page, result.pageSize)}
          </p>
          <ul className="desk-list" aria-label="Requests, newest first" aria-busy={loading}>
            {result.conversations.map((entry) => {
              const id = String(entry.id);
              return (
                <li key={id} className={desk.selectedId === id ? "is-selected" : undefined}>
                  <button
                    type="button"
                    className="desk-item"
                    aria-current={desk.selectedId === id ? "true" : undefined}
                    onClick={() => desk.select(id)}
                  >
                    <span className="desk-item-top">
                      <b>{entry.customerName}</b>
                      {entry.customerType === "guest" && <span className="desk-guest">Guest</span>}
                      <StatusChip status={entry.status} />
                    </span>
                    <span className="desk-preview">{entry.preview}</span>
                    <span className="desk-meta">
                      #{id} · {requestDate(entry.createdAt)}
                      {entry.agentName && ` · ${entry.agentName}`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {pages > 1 && (
            <nav className="desk-pages" aria-label="History pages">
              <Button
                variant="outline"
                disabled={history.page <= 1 || loading}
                onClick={() => history.setPage(history.page - 1)}
              >
                Previous
              </Button>
              <span>
                Page {history.page} of {pages}
              </span>
              <Button
                variant="outline"
                disabled={history.page >= pages || loading}
                onClick={() => history.setPage(history.page + 1)}
              >
                Next
              </Button>
            </nav>
          )}
        </>
      )}
    </>
  );
}
