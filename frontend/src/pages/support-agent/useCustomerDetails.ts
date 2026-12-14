import { useCallback, useEffect, useRef, useState } from "react";
import {
  type CustomerDetails,
  fetchCustomerDetails,
  SupportError,
} from "../../services/supportApi";

const wordsFor = (error: unknown) =>
  error instanceof SupportError ? error.message : new SupportError("server").message;

interface Loaded {
  /** The request these are the details for. */
  id: string;
  details: CustomerDetails | null;
  error: string | null;
  loading: boolean;
}

/**
 * SCRUM-50. The account behind the open request, loaded when another request is opened and on
 * "Refresh". Pass null for a guest's request, or when none is open.
 */
export function useCustomerDetails(id: string | null) {
  const [state, setState] = useState<Loaded | null>(null);
  /** The newest load, so an older answer that arrives late changes nothing. */
  const newest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++newest.current;
    if (id === null) return;
    // Only details already shown for this same request stay while they load again.
    setState((current) => ({
      id,
      details: current?.id === id ? current.details : null,
      error: null,
      loading: true,
    }));
    try {
      const details = await fetchCustomerDetails(id);
      if (turn === newest.current) setState({ id, details, error: null, loading: false });
    } catch (error) {
      if (turn !== newest.current) return;
      setState((current) => ({
        id,
        details: current?.id === id ? current.details : null,
        error: wordsFor(error),
        loading: false,
      }));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Never another request's customer, not even for one render.
  const own = state && state.id === id ? state : null;
  return {
    details: own?.details ?? null,
    error: own?.error ?? null,
    loading: id !== null && (own === null || own.loading),
    reload: () => void load(),
  };
}
