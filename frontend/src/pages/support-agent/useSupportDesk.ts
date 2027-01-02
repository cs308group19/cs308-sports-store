import { useCallback, useEffect, useRef, useState } from "react";
import { type LiveMode, openLiveChannel } from "../../services/liveChannel";
import {
  type AgentConversation,
  type AgentQueue,
  agentStreamUrl,
  agentTicket,
  claimConversation,
  fetchAgentConversation,
  fetchQueue,
  releaseConversation,
  resolveConversation,
  sendAgentMessage,
  SupportError,
  type SupportId,
  type SupportMessage,
} from "../../services/supportApi";
import {
  arrivalMessage,
  coalesced,
  markSeen,
  newArrivals,
  type Seen,
  trackSeen,
  unreadChats,
} from "../../utils/supportDesk";
import { addAgentMessage, applyAgentDetail } from "../../utils/supportThread";
import type { Notify } from "../../components/ui/Toast";

export type DeskTab = "queue" | "mine" | "history";
export type DeskAction = "claim" | "release" | "resolve" | "send";

const NO_FILES: File[] = [];

const isFatal = (error: unknown) =>
  error instanceof SupportError && (error.kind === "signed-out" || error.kind === "forbidden");

const wordsFor = (error: unknown) =>
  error instanceof SupportError ? error.message : new SupportError("server").message;

/** SCRUM-49. The agent's queue, chats and open request, kept live by the staff stream. */
export function useSupportDesk(notify: Notify) {
  const [queue, setQueue] = useState<AgentQueue | null>(null);
  const [queueFailed, setQueueFailed] = useState(false);
  const [mode, setMode] = useState<LiveMode>("connecting");
  /** Set when the desk cannot work at all, such as after the session ended. */
  const [stopped, setStopped] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<DeskTab>("queue");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AgentConversation | null>(null);
  /** Why the open request cannot be loaded. The next successful load clears it. */
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Why the last action on the open request failed. It stays until the next action. */
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ action: DeskAction; id: string } | null>(null);
  /** Unsent replies, so switching chats keeps them. */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  /** Chosen files by request (SCRUM-48), so one customer's file is never sent to another. */
  const [attached, setAttached] = useState<Record<string, File[]>>({});
  const [uploading, setUploading] = useState<{ id: string; progress: number | null } | null>(null);
  const [seen, setSeen] = useState<Seen>({});
  /** Rises when the stream reports a change, so the history can load again. */
  const [changes, setChanges] = useState(0);

  // For the stream's callbacks, which outlive renders.
  const selected = useRef<string | null>(null);
  const shown = useRef<AgentConversation | null>(null);
  const known = useRef<Set<string> | null>(null);
  const reopened = useRef(new Set<string>());
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  const show = useCallback((next: AgentConversation | null) => {
    shown.current = next;
    setDetail(next);
  }, []);

  /** Takes in a copy of a request, if it is still the one on screen. */
  const received = useCallback(
    (loaded: AgentConversation) => {
      const id = String(loaded.conversation.id);
      setSeen((current) => markSeen(current, id, loaded.conversation.lastMessageAt));
      if (selected.current !== id) return;
      show(applyAgentDetail(shown.current, loaded));
      setLoadError(null);
    },
    [show],
  );

  const loadQueue = useRef(
    coalesced(async () => {
      // Reopenings reported from now on belong to the next load: this one may miss them.
      const reported = new Set(reopened.current);
      try {
        const next = await fetchQueue();
        const arrivals = newArrivals(known.current, next, reported);
        known.current = arrivals.known;
        for (const id of reported) reopened.current.delete(id);
        setQueue(next);
        setQueueFailed(false);
        setSeen((current) => trackSeen(current, next.mine, selected.current));
        if (arrivals.arrived.length) notifyRef.current(arrivalMessage(arrivals.arrived));
      } catch (error) {
        setQueueFailed(true);
        throw error;
      }
    }),
  ).current;

  const loadSelected = useCallback(async () => {
    const id = selected.current;
    if (id === null) return;
    try {
      received(await fetchAgentConversation(id));
    } catch (error) {
      if (selected.current === id) setLoadError(wordsFor(error));
      // A request that cannot be shown must not stop the desk.
      if (!(error instanceof SupportError) || error.kind !== "not-found") throw error;
    }
  }, [received]);

  const refresh = useCallback(async () => {
    await Promise.all([loadQueue(), loadSelected()]);
  }, [loadQueue, loadSelected]);

  /** After an action or an event, when a failure is already covered by the next poll. */
  const refreshQuietly = useCallback(() => void refresh().catch(() => undefined), [refresh]);

  useEffect(() => {
    const channel = openLiveChannel({
      ticket: agentTicket,
      url: agentStreamUrl,
      events: ["queue", "message"],
      onEvent: (type, data) => {
        const event = data as {
          reason?: string;
          conversationId?: SupportId;
          message?: SupportMessage;
        };
        const id = String(event.conversationId);
        if (type === "message" && event.message) {
          const { message } = event;
          if (selected.current === id || message.senderType === "agent") {
            setSeen((current) => markSeen(current, id, message.createdAt));
          }
          if (selected.current === id) show(addAgentMessage(shown.current, id, message));
          void loadQueue().catch(() => undefined);
          return;
        }
        // "connected" needs nothing: the channel loads right after the first event.
        if (event.reason === "connected") return;
        setChanges((count) => count + 1);
        if (event.reason === "reopened") reopened.current.add(id);
        // Released by an agent: back in the queue, but not a new request.
        if (event.reason === "released") known.current?.add(id);
        void loadQueue().catch(() => undefined);
        if (selected.current === id) void loadSelected().catch(() => undefined);
      },
      load: refresh,
      isFatal,
      onFatal: (error) => setStopped(wordsFor(error)),
      onMode: setMode,
    });
    return channel.close;
  }, [attempt, refresh, loadQueue, loadSelected, show]);

  const select = useCallback(
    (id: SupportId | null) => {
      const next = id === null ? null : String(id);
      if (next === selected.current) return;
      selected.current = next;
      setSelectedId(next);
      setLoadError(null);
      setActionError(null);
      show(null);
      if (next !== null) void loadSelected().catch(() => undefined);
    },
    [loadSelected, show],
  );

  /** Runs one action on a request, with its failure told to the agent. */
  const act = async (action: DeskAction, id: string, work: () => Promise<void>): Promise<void> => {
    setBusy({ action, id });
    if (selected.current === id) setActionError(null);
    try {
      await work();
    } catch (error) {
      if (isFatal(error)) setStopped(wordsFor(error));
      else if (error instanceof SupportError && error.kind === "taken") {
        notifyRef.current(error.message, "warning");
      } else if (selected.current === id) setActionError(wordsFor(error));
      else notifyRef.current(wordsFor(error), "warning");
    } finally {
      setBusy(null);
      // Whatever happened, show how things stand now.
      refreshQuietly();
    }
  };

  const claim = (id: SupportId) => {
    const key = String(id);
    select(key);
    return act("claim", key, async () => {
      received(await claimConversation(key));
      if (selected.current === key) setTab("mine");
    });
  };

  const release = (id: SupportId) =>
    act("release", String(id), async () => {
      received(await releaseConversation(id));
      notifyRef.current("Released back to the queue");
    });

  const resolve = (id: SupportId) =>
    act("resolve", String(id), async () => {
      received(await resolveConversation(id));
      notifyRef.current("Marked as resolved");
    });

  const send = (id: SupportId, text: string) => {
    const key = String(id);
    const files = attached[key] ?? [];
    return act("send", key, async () => {
      const upload = files.length
        ? {
            files,
            onProgress: (progress: number | null) => setUploading({ id: key, progress }),
          }
        : undefined;
      let posted;
      try {
        posted = await sendAgentMessage(id, text, upload);
      } finally {
        setUploading(null);
      }
      setSeen((current) => markSeen(current, key, posted.message.createdAt));
      if (selected.current === key) show(addAgentMessage(shown.current, key, posted.message));
      setDrafts((current) => ({ ...current, [key]: "" }));
      setAttached((current) => ({ ...current, [key]: [] }));
    });
  };

  const retry = () => {
    setStopped(null);
    setAttempt((current) => current + 1);
  };

  return {
    queue,
    queueFailed,
    mode,
    stopped,
    retry,
    tab,
    setTab,
    changes,
    selectedId,
    select,
    detail,
    detailError: actionError ?? loadError,
    busy,
    claim,
    release,
    resolve,
    send,
    draft: selectedId === null ? "" : (drafts[selectedId] ?? ""),
    setDraft: (text: string) => {
      if (selectedId !== null) setDrafts((current) => ({ ...current, [selectedId]: text }));
    },
    files: (selectedId !== null && attached[selectedId]) || NO_FILES,
    setFiles: (files: File[]) => {
      if (selectedId === null) return;
      setAttached((current) => ({ ...current, [selectedId]: files }));
      // A refusal was about the files as they were.
      setActionError(null);
    },
    uploading: uploading && uploading.id === selectedId ? uploading : null,
    unread: unreadChats(seen, queue?.mine ?? [], selectedId),
  };
}

export type SupportDeskState = ReturnType<typeof useSupportDesk>;
