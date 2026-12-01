/**
 * SCRUM-49. The agent desk's decisions: what counts as a new request or a new message, and who
 * may reply. No React, no browser.
 */
import type {
  ActiveEntry,
  AgentConversation,
  AgentQueue,
  QueueEntry,
} from "../services/supportApi";

/**
 * The waiting requests that arrived since the last look: ones never seen before, and ones the
 * stream reported as reopened. The first look (`known` is null) reports none.
 */
export function newArrivals(
  known: ReadonlySet<string> | null,
  queue: AgentQueue,
  reopened: ReadonlySet<string>,
): { arrived: QueueEntry[]; known: Set<string> } {
  const next = new Set(known);
  const arrived: QueueEntry[] = [];
  for (const entry of queue.waiting) {
    const id = String(entry.id);
    if (known !== null && (!known.has(id) || reopened.has(id))) arrived.push(entry);
    next.add(id);
  }
  for (const entry of queue.mine) next.add(String(entry.id));
  return { arrived, known: next };
}

export function arrivalMessage(arrived: readonly QueueEntry[]): string {
  if (arrived.length > 1) return `${arrived.length} new support requests are waiting`;
  const [entry] = arrived;
  const from = entry.customerName === "Guest" ? "a guest" : entry.customerName;
  return entry.isReopened
    ? `A request from ${from} was reopened`
    : `New support request from ${from}`;
}

/** For each of my chats, the time of the newest message the agent has had on screen. */
export type Seen = Readonly<Record<string, string>>;

/** ISO times in the same form sort as text. */
export function markSeen(seen: Seen, id: string, at: string): Seen {
  return seen[id] !== undefined && seen[id] >= at ? seen : { ...seen, [id]: at };
}

/**
 * Brings `seen` up to date with the chat list: the open chat is seen to its end, a chat that is
 * new to the list starts as seen, and chats that left it are forgotten.
 */
export function trackSeen(seen: Seen, mine: readonly ActiveEntry[], openId: string | null): Seen {
  const next: Record<string, string> = {};
  for (const entry of mine) {
    const id = String(entry.id);
    next[id] = id === openId ? entry.lastMessageAt : (seen[id] ?? entry.lastMessageAt);
  }
  return next;
}

/** My chats with a message that has not been on screen. */
export function unreadChats(
  seen: Seen,
  mine: readonly ActiveEntry[],
  openId: string | null,
): Set<string> {
  return new Set(
    mine
      .filter((entry) => {
        const id = String(entry.id);
        return id !== openId && seen[id] !== undefined && entry.lastMessageAt > seen[id];
      })
      .map((entry) => String(entry.id)),
  );
}

/** Whether this agent can write in the request, and if not, why. */
export function replyState(
  request: Pick<AgentConversation, "isMine" | "assignedAgent"> & {
    conversation: Pick<AgentConversation["conversation"], "status">;
  },
): { canReply: boolean; hint: string } {
  const no = (hint: string) => ({ canReply: false, hint });
  switch (request.conversation.status) {
    case "waiting":
      return no("Claim this request to reply.");
    case "active":
      return request.isMine
        ? { canReply: true, hint: "" }
        : no(`${request.assignedAgent?.name ?? "Another agent"} is handling this request.`);
    case "resolved":
      return no("Resolved. If the customer replies, it returns to the queue.");
    case "closed":
      return no("This request is closed.");
  }
}

/**
 * Runs `work` once at a time. Calls made while it runs share one more run afterwards, so each
 * caller gets a result that is newer than its call and events in a burst cost two loads.
 */
export function coalesced(work: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let queued: Promise<void> | null = null;
  const start = (): Promise<void> => {
    const run = work().finally(() => {
      if (running === run) running = null;
    });
    running = run;
    return run;
  };
  return () => {
    if (queued) return queued;
    if (!running) return start();
    queued = running
      .catch(() => undefined)
      .then(() => {
        queued = null;
        return start();
      });
    return queued;
  };
}
