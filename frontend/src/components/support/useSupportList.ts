import { useCallback, useEffect, useRef, useState } from "react";
import {
  listConversations,
  onSupportChange,
  type SupportConversation,
} from "../../services/supportApi";
import { supportTokens } from "../../services/supportTokens";

/** How often the list and its badge catch up with what agents did. */
const REFRESH_MS = 60_000;

export interface SupportList {
  status: "loading" | "ready" | "error";
  conversations: SupportConversation[];
  reload: () => void;
}

interface Loaded {
  owner: string | null;
  status: SupportList["status"];
  conversations: SupportConversation[];
}

/**
 * SCRUM-116. The visitor's own requests: a customer's, or those whose tokens this browser keeps.
 * It loads again after this browser changes a request, every minute, and when asked.
 *
 * `owner` is the signed-in customer, or null for a guest. `enabled` is false for staff.
 */
export function useSupportList(owner: string | null, enabled: boolean): SupportList {
  const [loaded, setLoaded] = useState<Loaded>({ owner, status: "loading", conversations: [] });
  /** Rises with every load, so only the newest answer is shown. */
  const latest = useRef(0);

  const load = useCallback(() => {
    const mine = ++latest.current;
    // A guest without a token has no requests: nothing to ask.
    if (!enabled || (owner === null && supportTokens.all().length === 0)) {
      setLoaded({ owner, status: "ready", conversations: [] });
      return;
    }
    listConversations().then(
      ({ conversations }) => {
        if (latest.current === mine) setLoaded({ owner, status: "ready", conversations });
      },
      () => {
        if (latest.current !== mine) return;
        // Keep what this visitor already sees.
        setLoaded((current) =>
          current.owner === owner && current.status === "ready"
            ? current
            : { owner, status: "error", conversations: [] },
        );
      },
    );
  }, [owner, enabled]);

  useEffect(() => {
    load();
    const stop = onSupportChange(load);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, REFRESH_MS);
    return () => {
      latest.current++;
      stop();
      clearInterval(timer);
    };
  }, [load]);

  // Until the answer for this account arrives, nothing of another one is shown.
  const current = loaded.owner === owner;
  return {
    status: current ? loaded.status : "loading",
    conversations: current ? loaded.conversations : [],
    reload: load,
  };
}
