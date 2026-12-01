import { useEffect, useRef, useState } from "react";
import {
  fetchHistory,
  fetchSupportAgents,
  type HistoryPage,
  type SupportAgent,
  SupportError,
} from "../../services/supportApi";
import {
  filterProblem,
  type HistoryFilters,
  historyQuery,
  NO_FILTERS,
} from "../../utils/supportHistory";

/** Waits for typing to pause before searching. */
const SEARCH_DELAY_MS = 300;

const wordsFor = (error: unknown) =>
  error instanceof SupportError ? error.message : new SupportError("server").message;

/**
 * SCRUM-116. The history tab: its filters, the page of results and the agents to filter by. It
 * loads while the tab is open, and again when `changes` says something happened.
 */
export function useSupportHistory(active: boolean, changes: number) {
  const [filters, setFilters] = useState<HistoryFilters>(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<HistoryPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [agents, setAgents] = useState<SupportAgent[]>([]);
  const [attempt, setAttempt] = useState(0);
  /** The query of the last load, to wait only when the search text changed. */
  const lastSearch = useRef("");
  const problem = filterProblem(filters);
  const query = historyQuery(filters, page);

  useEffect(() => {
    if (!active || problem) return;
    let current = true;
    const typed = lastSearch.current !== filters.q;
    lastSearch.current = filters.q;
    setLoading(true);
    const timer = setTimeout(
      () => {
        fetchHistory(query).then(
          (loaded) => {
            if (!current) return;
            setResult(loaded);
            setError(null);
            setLoading(false);
          },
          (failure: unknown) => {
            if (!current) return;
            setError(wordsFor(failure));
            setLoading(false);
          },
        );
      },
      typed ? SEARCH_DELAY_MS : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [active, query, problem, changes, attempt]);

  useEffect(() => {
    if (!active) return;
    let current = true;
    fetchSupportAgents().then(
      (loaded) => {
        if (current) setAgents(loaded);
      },
      // The list still works without the agent filter.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [active, attempt]);

  return {
    filters,
    /** Changing a filter starts at the first page again. */
    filter: (change: Partial<HistoryFilters>) => {
      setFilters((current) => ({ ...current, ...change }));
      setPage(1);
    },
    clear: () => {
      setFilters(NO_FILTERS);
      setPage(1);
    },
    page,
    setPage,
    result,
    loading,
    problem,
    error,
    retry: () => setAttempt((count) => count + 1),
    agents,
  };
}

export type SupportHistoryState = ReturnType<typeof useSupportHistory>;
