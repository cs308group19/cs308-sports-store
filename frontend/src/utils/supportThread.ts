/**
 * SCRUM-47. One support request as a screen shows it, put together from loads and stream events
 * that can arrive in any order and more than once.
 */
import type {
  AgentConversation,
  ConversationDetail,
  SupportEvent,
  SupportId,
  SupportMessage,
  SupportStatus,
} from "../services/supportApi";

/** Ids are positive whole numbers, sent as strings when too large for a number. */
export function compareIds(a: SupportId, b: SupportId): number {
  const x = String(a);
  const y = String(b);
  return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0);
}

/** Both lists as one, each id once (the newer copy wins), in id order. */
export function mergeById<T extends { id: SupportId }>(
  current: readonly T[],
  incoming: readonly T[],
): T[] {
  const byId = new Map<string, T>();
  for (const item of [...current, ...incoming]) byId.set(String(item.id), item);
  return [...byId.values()].sort((a, b) => compareIds(a.id, b.id));
}

/** Whether `events` ends before `than` does: it was read before a change we already know of. */
function behind(events: readonly SupportEvent[], than: readonly SupportEvent[]): boolean {
  const newest = than.at(-1);
  if (!newest) return false;
  const last = events.at(-1);
  return !last || compareIds(last.id, newest.id) < 0;
}

export interface Thread {
  /** Whether the request has been loaded: until then only stream events are known. */
  loaded: boolean;
  status: SupportStatus | null;
  messages: SupportMessage[];
  events: SupportEvent[];
  queuePosition: number | null;
  agentName: string | null;
  lastHandledBy: string | null;
  isOpenNow: boolean | null;
  /** Rises with every standing the stream reports, to spot a load that was overtaken. */
  revision: number;
}

export const emptyThread: Thread = {
  loaded: false,
  status: null,
  messages: [],
  events: [],
  queuePosition: null,
  agentName: null,
  lastHandledBy: null,
  isOpenNow: null,
  revision: 0,
};

/** `since` is the thread's revision when the load was started. */
export function applyDetail(thread: Thread, detail: ConversationDetail, since: number): Thread {
  const merged = {
    ...thread,
    loaded: true,
    messages: mergeById(thread.messages, detail.messages),
    events: mergeById(thread.events, detail.events),
  };
  const older = behind(detail.events, thread.events);
  // Same history, but the stream has spoken since the load was sent.
  const overtaken =
    thread.revision !== since &&
    detail.events.at(-1)?.id === thread.events.at(-1)?.id &&
    thread.status !== null;
  if (older || overtaken) return merged;
  return {
    ...merged,
    status: detail.conversation.status,
    queuePosition: detail.queuePosition,
    agentName: detail.agentName,
    lastHandledBy: detail.lastHandledBy,
    isOpenNow: detail.isOpenNow,
  };
}

/** The `data` of a conversation stream's `status` event. */
export interface StatusUpdate {
  status: SupportStatus;
  queuePosition: number | null;
  agentName: string | null;
  lastHandledBy: string | null;
  isOpenNow: boolean;
  /** The change behind it, or null on the first event of a connection. */
  event: SupportEvent | null;
}

export function applyStatus(thread: Thread, update: StatusUpdate): Thread {
  const events = update.event ? mergeById(thread.events, [update.event]) : thread.events;
  // A change older than one already known adds its line but says nothing about now.
  if (update.event && behind([update.event], thread.events)) return { ...thread, events };
  return {
    ...thread,
    events,
    status: update.status,
    queuePosition: update.queuePosition,
    agentName: update.agentName,
    lastHandledBy: update.lastHandledBy,
    isOpenNow: update.isOpenNow,
    revision: thread.revision + 1,
  };
}

export function applyQueue(
  thread: Thread,
  update: { queuePosition: number | null; isOpenNow: boolean },
): Thread {
  if (thread.status !== null && thread.status !== "waiting") return thread;
  return {
    ...thread,
    queuePosition: update.queuePosition,
    isOpenNow: update.isOpenNow,
    revision: thread.revision + 1,
  };
}

export function applyMessage(thread: Thread, message: SupportMessage): Thread {
  return { ...thread, messages: mergeById(thread.messages, [message]) };
}

/** One event of a conversation stream. Unknown or incomplete ones change nothing. */
export function applyStreamEvent(thread: Thread, type: string, data: unknown): Thread {
  if (typeof data !== "object" || data === null) return thread;
  if (type === "status" && "status" in data) return applyStatus(thread, data as StatusUpdate);
  if (type === "queue" && "queuePosition" in data) {
    return applyQueue(thread, data as { queuePosition: number | null; isOpenNow: boolean });
  }
  if (type === "message" && "message" in data) {
    return applyMessage(thread, (data as { message: SupportMessage }).message);
  }
  return thread;
}

/**
 * The agent's copy of a request after a load. Messages the stream delivered meanwhile are kept,
 * and a load that is older than what is shown only adds messages.
 */
export function applyAgentDetail(
  current: AgentConversation | null,
  loaded: AgentConversation,
): AgentConversation {
  if (!current || String(current.conversation.id) !== String(loaded.conversation.id)) {
    return loaded;
  }
  const messages = mergeById(current.messages, loaded.messages);
  return behind(loaded.events, current.events) ? { ...current, messages } : { ...loaded, messages };
}

export function addAgentMessage(
  current: AgentConversation | null,
  id: SupportId,
  message: SupportMessage,
): AgentConversation | null {
  if (!current || String(current.conversation.id) !== String(id)) return current;
  return { ...current, messages: mergeById(current.messages, [message]) };
}
