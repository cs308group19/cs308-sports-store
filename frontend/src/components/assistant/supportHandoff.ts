/**
 * SCRUM-47. "Talk to a person": which part of the Rally panel is showing, and which support
 * request this browser follows. A plain state machine, without React.
 */
import type { SupportId } from "../../services/supportApi";
import type { GuestDetails } from "../../utils/supportView";

export const HANDOFF_KEY = "rally.support.current";

/**
 * "rally": the assistant. "details": a guest's name and email. "compose": the first message.
 * "conversation": a request that exists.
 */
export type HandoffView = "rally" | "details" | "compose" | "conversation";

export interface Handoff {
  /** The account this belongs to, null for a guest. */
  owner: string | null;
  view: HandoffView;
  /** The request being followed. It is saved, so it survives page changes and reloads. */
  requestId: SupportId | null;
  /** A guest's details, held in memory until the first message is sent. */
  guest: GuestDetails | null;
  /** Why the panel just changed, when that needs saying. */
  notice: string | null;
}

export type HandoffEvent =
  /** "Chat with a person". `openRequest` is the one still waiting or in progress, if any. */
  | { type: "chat"; openRequest: SupportId | null }
  | { type: "details"; guest: GuestDetails }
  | { type: "editDetails" }
  | { type: "started"; id: SupportId; alreadyOpen: boolean }
  /** The backend named another request to continue in. */
  | { type: "switch"; id: SupportId; notice: string }
  /** An open request found on the server, for example one started on another device. */
  | { type: "found"; id: SupportId }
  /** "Back to Rally". `finished`: the request is closed, so there is nothing to come back to. */
  | { type: "back"; finished: boolean }
  | { type: "resume" }
  | { type: "new" }
  /** The followed request no longer exists for this visitor. */
  | { type: "gone" }
  | { type: "account"; userId: string | null };

export const ALREADY_OPEN_NOTICE = "You already had an open request, so your message went there.";
export const GONE_NOTICE = "That support request is no longer available here.";

export function initialHandoff(owner: string | null = null): Handoff {
  return { owner, view: "rally", requestId: null, guest: null, notice: null };
}

/** Where a new request starts: customers go straight to the message. */
function newRequestView(state: Handoff): HandoffView {
  return state.owner !== null || state.guest !== null ? "compose" : "details";
}

export function handoffReducer(state: Handoff, event: HandoffEvent): Handoff {
  switch (event.type) {
    case "chat":
      return event.openRequest === null
        ? { ...state, view: newRequestView(state), notice: null }
        : { ...state, view: "conversation", requestId: event.openRequest, notice: null };
    case "details":
      return state.view === "details"
        ? { ...state, view: "compose", guest: event.guest, notice: null }
        : state;
    case "editDetails":
      return state.view === "compose" && state.owner === null
        ? { ...state, view: "details" }
        : state;
    case "started":
      return {
        ...state,
        // Someone who went back to Rally while it was sending stays there.
        view: state.view === "rally" ? "rally" : "conversation",
        requestId: event.id,
        guest: null,
        notice: event.alreadyOpen ? ALREADY_OPEN_NOTICE : null,
      };
    case "switch":
      return { ...state, view: "conversation", requestId: event.id, notice: event.notice };
    case "found":
      return state.requestId === null ? { ...state, requestId: event.id } : state;
    case "back":
      return {
        ...state,
        view: "rally",
        requestId: event.finished ? null : state.requestId,
        notice: null,
      };
    case "resume":
      return state.requestId === null ? state : { ...state, view: "conversation", notice: null };
    case "new":
      return { ...state, view: newRequestView(state), requestId: null, notice: null };
    case "gone":
      return { ...state, view: "rally", requestId: null, notice: GONE_NOTICE };
    case "account": {
      if (event.userId === state.owner) return state;
      // A guest who signs in keeps their request: the saved token still opens it.
      if (state.owner === null) {
        return {
          ...state,
          owner: event.userId,
          view: state.view === "details" ? "compose" : state.view,
          guest: null,
        };
      }
      // After signing out or switching accounts, nobody sees the other customer's request.
      return initialHandoff(event.userId);
    }
  }
}

/** Only who, which request and whether it was on screen: never names, emails or messages. */
export function serializeHandoff({ owner, view, requestId }: Handoff): string {
  const open = view === "conversation" && requestId !== null;
  return JSON.stringify({ owner, requestId, view: open ? "conversation" : "rally" });
}

export function parseHandoff(raw: string | null): Handoff {
  if (!raw) return initialHandoff();
  try {
    const saved = JSON.parse(raw) as Partial<Handoff> | null;
    const requestId = saved?.requestId;
    const valid =
      (typeof requestId === "number" && Number.isSafeInteger(requestId) && requestId > 0) ||
      (typeof requestId === "string" && /^[1-9]\d{0,18}$/.test(requestId));
    return {
      ...initialHandoff(typeof saved?.owner === "string" ? saved.owner : null),
      requestId: valid ? requestId : null,
      view: valid && saved?.view === "conversation" ? "conversation" : "rally",
    };
  } catch {
    return initialHandoff();
  }
}

type HandoffStorage = Pick<Storage, "getItem" | "setItem">;

/** The saved state as this account may see it. `storage` is a function: reading it can throw. */
export function loadHandoff(storage: () => HandoffStorage, userId: string | null): Handoff {
  let saved = initialHandoff();
  try {
    saved = parseHandoff(storage().getItem(HANDOFF_KEY));
  } catch {
    // Storage is blocked: start fresh.
  }
  return handoffReducer(saved, { type: "account", userId });
}

export function saveHandoff(storage: () => HandoffStorage, state: Handoff): void {
  try {
    storage().setItem(HANDOFF_KEY, serializeHandoff(state));
  } catch {
    // Storage is full or blocked: the request is then followed until the page is closed.
  }
}

/** The request still waiting or in progress, from a list that is newest first. */
export function openRequestIn(
  conversations: readonly { id: SupportId; status: string }[],
): SupportId | null {
  return (
    conversations.find(({ status }) => status === "waiting" || status === "active")?.id ?? null
  );
}
