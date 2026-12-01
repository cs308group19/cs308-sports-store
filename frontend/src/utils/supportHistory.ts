/** SCRUM-116. The agents' history: its filters, address and page text. No React, no browser. */
import type { SupportStatus } from "../services/supportApi";

export const MAX_HISTORY_SEARCH = 100;

export interface HistoryFilters {
  status: SupportStatus | "";
  /** YYYY-MM-DD, as a date field gives it. */
  from: string;
  to: string;
  agentId: string;
  /** Part of a name or email address. */
  q: string;
}

export const NO_FILTERS: HistoryFilters = { status: "", from: "", to: "", agentId: "", q: "" };

export const hasFilters = (filters: HistoryFilters): boolean =>
  Object.values(filters).some((value) => value.trim() !== "");

/** Why these filters cannot be searched, or null. */
export function filterProblem({ from, to }: HistoryFilters): string | null {
  return from && to && from > to ? "The first date is after the last one." : null;
}

/** The query string the history route takes: only what is filled in. */
export function historyQuery(filters: HistoryFilters, page = 1): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) {
    const text = value.split("\u0000").join("").trim().slice(0, MAX_HISTORY_SEARCH);
    if (text) query.set(name, text);
  }
  if (page > 1) query.set("page", String(page));
  return query.toString();
}

export const pageCount = (total: number, pageSize: number) =>
  Math.max(1, Math.ceil(total / pageSize));

/** "26–27 of 27", or "No requests". */
export function rangeLabel(total: number, page: number, pageSize: number): string {
  if (total === 0) return "No requests";
  const first = (page - 1) * pageSize + 1;
  if (first > total) return `0 of ${total}`;
  const last = Math.min(total, page * pageSize);
  return first === last ? `${first} of ${total}` : `${first}–${last} of ${total}`;
}
