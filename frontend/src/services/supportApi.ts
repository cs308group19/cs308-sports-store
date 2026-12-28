/**
 * SCRUM-47 and SCRUM-49. Every live support route of the backend (backend/README.md, "Live
 * support"): the customer and guest side, the support agent side, and the stream addresses.
 */
import { supabase } from "../lib/supabase";
import { ALLOWED_TYPES, type FileCategory } from "../utils/supportFiles";
import { supportTokens } from "./supportTokens";
import { postForm, uploadForm } from "./supportUpload";

const API_URL = import.meta.env.VITE_API_URL || "/api";

/** How long to wait for an answer before saying the connection failed. */
export const SUPPORT_TIMEOUT_MS = 10_000;
/** Longer for writes: giving up early invites sending the same message twice. */
export const SEND_TIMEOUT_MS = 20_000;
/** A 25 MB video on a slow connection. */
export const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;

export type SupportId = number | string;
export type SupportStatus = "waiting" | "active" | "resolved" | "closed";
export type SenderType = "customer" | "guest" | "agent" | "context";
export type ActorType = "customer" | "guest" | "agent" | "system";

/** A file of a message (SCRUM-48). `fetchAttachment` gets its bytes. */
export interface SupportAttachment {
  id: SupportId;
  fileName: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
}

export interface SupportMessage {
  id: SupportId;
  senderType: SenderType;
  /** For a customer, the agent's first name on agent messages. */
  senderName: string | null;
  body: string;
  createdAt: string;
  attachments: SupportAttachment[];
}

export interface SupportEvent {
  id: SupportId;
  fromStatus: SupportStatus | null;
  toStatus: SupportStatus;
  actorType: ActorType;
  actorName: string | null;
  note: string | null;
  createdAt: string;
}

export interface SupportConversation {
  id: SupportId;
  status: SupportStatus;
  preview: string;
  createdAt: string;
  lastMessageAt: string;
  resolvedAt: string | null;
  closedAt: string | null;
}

export interface Opening {
  isOpenNow: boolean;
  nextOpenAt: string | null;
}

export interface Standing {
  queuePosition: number | null;
  agentName: string | null;
  lastHandledBy: string | null;
}

export interface ConversationList extends Opening {
  conversations: SupportConversation[];
}

export interface ConversationDetail extends Opening, Standing {
  conversation: SupportConversation;
  messages: SupportMessage[];
  events: SupportEvent[];
}

export interface CreatedConversation extends Opening {
  conversation: SupportConversation;
  guestToken?: string;
  queuePosition: number | null;
}

export interface PostedMessage extends Opening {
  message: SupportMessage;
  conversation: SupportConversation;
  queuePosition: number | null;
}

export interface RallyTurn {
  role: "user" | "assistant";
  content: string;
}

export interface NewConversation {
  message: string;
  /** Guests only. */
  name?: string;
  email?: string;
  rallyTranscript?: RallyTurn[];
}

export interface QueueEntry {
  id: SupportId;
  customerName: string;
  preview: string;
  waitingSince: string;
  waitingSeconds: number;
  isReopened: boolean;
  lastHandledBy: string | null;
}

export interface ActiveEntry {
  id: SupportId;
  customerName: string;
  preview: string;
  claimedAt: string | null;
  lastMessageAt: string;
}

export interface AgentQueue extends Opening {
  waiting: QueueEntry[];
  mine: ActiveEntry[];
}

export interface AgentConversation extends Opening {
  conversation: SupportConversation & { claimedAt: string | null };
  customer: { type: "customer" | "guest"; name: string; email: string | null };
  assignedAgent: { id: string; name: string } | null;
  isMine: boolean;
  queuePosition: number | null;
  lastHandledBy: string | null;
  messages: SupportMessage[];
  events: SupportEvent[];
}

export interface AgentPostedMessage {
  message: SupportMessage;
  conversation: SupportConversation;
}

/** The account behind a customer's request, next to the agent's chat (SCRUM-50). */
export interface CustomerDetails {
  name: string;
  email: string;
  memberSince: string;
  cart: {
    items: {
      productId: string;
      name: string;
      size?: string;
      quantity: number;
      price: number;
      lineTotal: number;
    }[];
    total: number;
  };
  /** The newest five, with their delivery status. */
  orders: {
    id: SupportId;
    orderNumber: string;
    placedAt: string;
    status: "processing" | "in_transit" | "delivered" | "cancelled";
    total: number;
    items: { name: string; size?: string; quantity: number }[];
  }[];
  wishlist: { productId: SupportId; name: string; price: number; inStock: boolean }[];
}

/** One row of the agents' history (SCRUM-116). */
export interface HistoryEntry {
  id: SupportId;
  status: SupportStatus;
  customerType: "customer" | "guest";
  customerName: string;
  customerEmail: string | null;
  preview: string;
  agentName: string | null;
  createdAt: string;
  lastMessageAt: string;
}

export interface HistoryPage {
  conversations: HistoryEntry[];
  total: number;
  page: number;
  pageSize: number;
}

export interface SupportAgent {
  id: string;
  name: string;
}

/**
 * Why a request failed. "taken": another agent claimed it first. "conflict": the request is no
 * longer in the state this action needs. "gone": an emailed link that has stopped working.
 * "offline": no answer from the server.
 */
export type SupportFailure =
  | "not-found"
  | "taken"
  | "conflict"
  | "gone"
  | "busy"
  | "invalid"
  | "signed-out"
  | "forbidden"
  | "offline"
  | "server";

const FALLBACK_MESSAGES: Record<SupportFailure, string> = {
  "not-found": "This support request can't be found.",
  taken: "Already taken",
  conflict: "This request just changed. Please try again.",
  gone: "This link no longer works.",
  busy: "Too many messages. Please wait a minute and try again.",
  invalid: "That couldn't be sent. Check what you typed and try again.",
  "signed-out": "Your session has ended. Please log in again.",
  forbidden: "Your account can't do this.",
  offline: "Can't reach support. Check your connection and try again.",
  server: "Something went wrong on our side. Please try again.",
};

/** Kinds whose server message is written for the person reading it. */
const SERVER_WORDED: ReadonlySet<SupportFailure> = new Set(["conflict", "gone", "busy"]);

export class SupportError extends Error {
  readonly kind: SupportFailure;
  /** With a "conflict": the customer already has this other request open. */
  readonly openConversationId?: SupportId;

  constructor(kind: SupportFailure, message?: string, openConversationId?: SupportId) {
    super(message ?? FALLBACK_MESSAGES[kind]);
    this.name = "SupportError";
    this.kind = kind;
    this.openConversationId = openConversationId;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `uploading`: a refusal then names the file and the reason, for the person to read. */
function failureOf(status: number, body: unknown, uploading = false): SupportError {
  const fields = isRecord(body) ? body : {};
  const message = typeof fields.message === "string" ? fields.message : undefined;
  const kind: SupportFailure =
    status === 404
      ? "not-found"
      : status === 409
        ? message === FALLBACK_MESSAGES.taken
          ? "taken"
          : "conflict"
        : status === 410
          ? "gone"
          : status === 429
            ? "busy"
            : status === 400 || status === 413
              ? "invalid"
              : status === 401
                ? "signed-out"
                : status === 403
                  ? "forbidden"
                  : "server";
  const open = fields.openConversationId;
  return new SupportError(
    kind,
    SERVER_WORDED.has(kind) || (uploading && kind === "invalid") ? message : undefined,
    typeof open === "number" || typeof open === "string" ? open : undefined,
  );
}

/** Files to send with a message, and who to tell how far they are. */
export interface Upload {
  files: readonly File[];
  onProgress?: (fraction: number | null) => void;
}

interface Sent {
  method?: "GET" | "POST";
  body?: unknown;
  timeoutMs?: number;
  /** Sent as multipart/form-data in place of `body`. */
  upload?: Upload & { message: string };
  /** A good answer is a file, not JSON. */
  download?: boolean;
}

interface Answer {
  status: number;
  body: unknown;
}

async function send(path: string, sent: Sent, headers: Record<string, string>): Promise<Answer> {
  if (sent.upload) {
    const { message, files, onProgress = () => undefined } = sent.upload;
    try {
      return await postForm(`${API_URL}${path}`, uploadForm(message, files), headers, onProgress);
    } catch {
      throw new SupportError("offline");
    }
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), sent.timeoutMs ?? SUPPORT_TIMEOUT_MS);
  try {
    const response = await fetch(`${API_URL}${path}`, {
      method: sent.method ?? "GET",
      headers: {
        ...headers,
        ...(sent.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: sent.body === undefined ? undefined : JSON.stringify(sent.body),
      signal: controller.signal,
    });
    // A file cut off on the way is a failed download, not an empty file.
    const body: unknown =
      sent.download && response.ok
        ? await response.blob()
        : await response.json().catch(() => null);
    return { status: response.status, body };
  } catch {
    throw new SupportError("offline");
  } finally {
    clearTimeout(timer);
  }
}

async function accessToken(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

/** The refresh on its way, so requests that fail together refresh once between them. */
let refreshing: Promise<boolean> | null = null;

/** True when there is a new session to try again with. */
function refreshedSession(): Promise<boolean> {
  refreshing ??= supabase.auth
    .refreshSession()
    .then(
      ({ data, error }) => !error && data.session !== null,
      () => false,
    )
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/**
 * Sends with the session (and, for a customer or guest, the saved support tokens). When the
 * answer suggests the session has expired, refreshes it once and asks again.
 */
async function authorised(
  path: string,
  sent: Sent,
  options: { tokens: boolean; looksExpired: (status: number) => boolean },
): Promise<Answer> {
  const attempt = async () => {
    const session = await accessToken();
    const tokens = options.tokens ? supportTokens.all() : [];
    const answer = await send(path, sent, {
      ...(session ? { Authorization: `Bearer ${session}` } : {}),
      ...(tokens.length ? { "X-Support-Token": tokens.join(",") } : {}),
    });
    return { answer, session };
  };
  const first = await attempt();
  if (first.session === null || !options.looksExpired(first.answer.status)) return first.answer;
  // Another request may have renewed the session while this one was on its way.
  const renewed = (await accessToken()) !== first.session || (await refreshedSession());
  if (!renewed) return first.answer;
  return (await attempt()).answer;
}

/** `shape` rejects an answer the app could not use, such as a proxy's HTML page. */
function read<T>(
  answer: Answer,
  shape: (body: Record<string, unknown>) => boolean,
  uploading = false,
): T {
  if (answer.status < 200 || answer.status > 299) {
    throw failureOf(answer.status, answer.body, uploading);
  }
  if (!isRecord(answer.body) || !shape(answer.body)) throw new SupportError("server");
  return answer.body as T;
}

// ---------- Customers and guests ----------

/** Called after this browser changed a request, so lists and badges can load again. */
const changeListeners = new Set<() => void>();

export function onSupportChange(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => void changeListeners.delete(listener);
}

function changed<T>(result: T): T {
  for (const listener of changeListeners) listener();
  return result;
}

/**
 * The backend treats an expired session as a guest's, so a customer's own request answers 404.
 * `looksExpired` is widened where a guest would be refused some other way.
 */
const asVisitor = (path: string, sent: Sent = {}, alsoExpired?: number) =>
  authorised(path, sent, {
    tokens: true,
    looksExpired: (status) => status === 404 || status === alsoExpired,
  });

const conversationPath = (id: SupportId) =>
  `/support/conversations/${encodeURIComponent(String(id))}`;

const hasConversation = (body: Record<string, unknown>) => isRecord(body.conversation);
const hasThread = (body: Record<string, unknown>) =>
  isRecord(body.conversation) && Array.isArray(body.messages) && Array.isArray(body.events);
const hasMessage = (body: Record<string, unknown>) =>
  isRecord(body.message) && isRecord(body.conversation);

/**
 * Creates a request. `created` is false when the caller already had an open one: the backend
 * then returns that one and does NOT add the message.
 */
export async function createConversation(
  input: NewConversation,
): Promise<CreatedConversation & { created: boolean }> {
  const answer = await asVisitor(
    "/support/conversations",
    { method: "POST", body: input, timeoutMs: SEND_TIMEOUT_MS },
    // A signed-in customer sends no name; refused as invalid, the session was not accepted.
    input.name === undefined ? 400 : undefined,
  );
  const body = read<CreatedConversation>(answer, hasConversation);
  // Saved first: without it the guest could never open the request again.
  if (body.guestToken) supportTokens.add(body.guestToken);
  return changed({ ...body, created: answer.status === 201 });
}

export interface Started {
  id: SupportId;
  /** The caller already had an open request, and the message went there. */
  alreadyOpen: boolean;
  /** Set when that request exists but the message could not be added to it. */
  unsent?: SupportError;
}

/** Sends a first message so that it is never lost, whether or not a request was already open. */
export async function startConversation(input: NewConversation): Promise<Started> {
  const result = await createConversation(input);
  const { id } = result.conversation;
  if (result.created) return { id, alreadyOpen: false };
  try {
    await sendMessage(id, input.message);
    return { id, alreadyOpen: true };
  } catch (error) {
    if (!(error instanceof SupportError)) throw error;
    return { id, alreadyOpen: true, unsent: error };
  }
}

export async function listConversations(): Promise<ConversationList> {
  return read(await asVisitor("/support/conversations"), (body) =>
    Array.isArray(body.conversations),
  );
}

export async function getConversation(id: SupportId): Promise<ConversationDetail> {
  return read(await asVisitor(conversationPath(id)), hasThread);
}

/** A message as JSON, or as a form when files go with it. */
function messageRequest(message: string, upload?: Upload): Sent {
  return upload?.files.length
    ? { method: "POST", upload: { ...upload, message } }
    : { method: "POST", body: { message }, timeoutMs: SEND_TIMEOUT_MS };
}

export async function sendMessage(
  id: SupportId,
  message: string,
  upload?: Upload,
): Promise<PostedMessage> {
  const request = messageRequest(message, upload);
  const answer = await asVisitor(`${conversationPath(id)}/messages`, request);
  return changed(read<PostedMessage>(answer, hasMessage, request.upload !== undefined));
}

export async function closeConversation(id: SupportId): Promise<ConversationDetail> {
  const answer = await asVisitor(`${conversationPath(id)}/close`, {
    method: "POST",
    timeoutMs: SEND_TIMEOUT_MS,
  });
  return changed(read<ConversationDetail>(answer, hasThread));
}

/** Links on their way, so a page that asks twice gets one token. */
const openingLinks = new Map<string, Promise<void>>();

/**
 * SCRUM-116. Exchanges the signed `t` of an emailed link for a guest token of this browser's own.
 * Afterwards the request opens like any other. Throws "not-found" for a wrong link and "gone" for
 * one that has stopped working.
 */
export function openRequestLink(id: SupportId, linkToken: string): Promise<void> {
  const key = `${id} ${linkToken}`;
  let opening = openingLinks.get(key);
  if (!opening) {
    opening = (async () => {
      const answer = await asVisitor(`${conversationPath(id)}/link`, {
        method: "POST",
        body: { token: linkToken },
      });
      const { guestToken } = read<{ guestToken: string | null }>(
        answer,
        (body) => body.guestToken === null || typeof body.guestToken === "string",
      );
      if (guestToken) supportTokens.add(guestToken);
      changed(null);
    })().finally(() => openingLinks.delete(key));
    openingLinks.set(key, opening);
  }
  return opening;
}

/**
 * SCRUM-116. Moves this browser's guest requests with the account's email address to the signed-in
 * customer, and says how many moved. Without saved tokens there is nothing to ask.
 */
export async function linkGuestRequests(): Promise<number> {
  if (supportTokens.all().length === 0) return 0;
  const answer = await authorised(
    "/me/support/link",
    { method: "POST" },
    { tokens: true, looksExpired: (status) => status === 401 },
  );
  const { linked } = read<{ linked: number }>(answer, (body) => typeof body.linked === "number");
  if (linked > 0) changed(null);
  return linked;
}

const hasTicket = (body: Record<string, unknown>) => typeof body.ticket === "string";

/** A ticket for one conversation's stream. It lives 60 seconds. */
export async function conversationTicket(id: SupportId): Promise<string> {
  const answer = await asVisitor("/support/stream-ticket", {
    method: "POST",
    body: { conversationId: id },
  });
  return read<{ ticket: string }>(answer, hasTicket).ticket;
}

export function conversationStreamUrl(id: SupportId, ticket: string): string {
  return `${API_URL}${conversationPath(id)}/stream?ticket=${encodeURIComponent(ticket)}`;
}

// ---------- Support agents ----------

const asAgent = (path: string, sent: Sent = {}) =>
  authorised(path, sent, { tokens: false, looksExpired: (status) => status === 401 });

const staffPath = (id: SupportId) =>
  `/staff/support/conversations/${encodeURIComponent(String(id))}`;

export async function fetchQueue(): Promise<AgentQueue> {
  return read(
    await asAgent("/staff/support/queue"),
    (body) => Array.isArray(body.waiting) && Array.isArray(body.mine),
  );
}

/** `query` is the history's filters and page (utils/supportHistory.ts). */
export async function fetchHistory(query: string): Promise<HistoryPage> {
  return read(
    await asAgent(`/staff/support/conversations${query ? `?${query}` : ""}`),
    (body) => Array.isArray(body.conversations) && typeof body.total === "number",
  );
}

export async function fetchSupportAgents(): Promise<SupportAgent[]> {
  const answer = await asAgent("/staff/support/agents");
  if (answer.status !== 200) throw failureOf(answer.status, answer.body);
  if (!Array.isArray(answer.body)) throw new SupportError("server");
  return answer.body as SupportAgent[];
}

export async function fetchAgentConversation(id: SupportId): Promise<AgentConversation> {
  return read(await asAgent(staffPath(id)), hasThread);
}

async function agentAction(
  id: SupportId,
  action: "claim" | "release" | "resolve",
): Promise<AgentConversation> {
  return read(
    await asAgent(`${staffPath(id)}/${action}`, { method: "POST", timeoutMs: SEND_TIMEOUT_MS }),
    hasThread,
  );
}

export const claimConversation = (id: SupportId) => agentAction(id, "claim");
export const releaseConversation = (id: SupportId) => agentAction(id, "release");
export const resolveConversation = (id: SupportId) => agentAction(id, "resolve");

export async function sendAgentMessage(
  id: SupportId,
  message: string,
  upload?: Upload,
): Promise<AgentPostedMessage> {
  const request = messageRequest(message, upload);
  return read(
    await asAgent(`${staffPath(id)}/messages`, request),
    hasMessage,
    request.upload !== undefined,
  );
}

/** SCRUM-50. Only for a signed-in customer's request: a guest's answers "not-found". */
export async function fetchCustomerDetails(id: SupportId): Promise<CustomerDetails> {
  return read(
    await asAgent(`${staffPath(id)}/customer`),
    (body) =>
      isRecord(body.cart) &&
      Array.isArray(body.cart.items) &&
      Array.isArray(body.orders) &&
      Array.isArray(body.wishlist),
  );
}

// ---------- Files ----------

export interface SignedAttachmentUrl {
  url: string | null;
  expiresInSeconds: number | null;
}

/**
 * Requests a short-lived signed URL for a private bucket attachment. Returns `{ url: null }`
 * when the backend uses local disk storage so callers fall back seamlessly to `fetchAttachment`.
 */
export async function fetchAttachmentUrl(
  file: Pick<SupportAttachment, "id">,
  audience: "customer" | "agent",
  disposition: "inline" | "attachment" = "attachment",
): Promise<SignedAttachmentUrl> {
  const answer = await authorised(
    `/support/attachments/${encodeURIComponent(String(file.id))}/url`,
    { method: "POST", body: { disposition } },
    {
      tokens: audience === "customer",
      looksExpired: (status) => status === 404,
    },
  );
  return read<SignedAttachmentUrl>(
    answer,
    (body) =>
      (body.url === null || typeof body.url === "string") &&
      (body.expiresInSeconds === null || typeof body.expiresInSeconds === "number"),
  );
}

/**
 * SCRUM-48. The bytes of an attached file. The route needs the session or the support token,
 * which an <img> or a link cannot send. The type is the server's, if it is one we allow.
 */
export async function fetchAttachment(
  file: Pick<SupportAttachment, "id" | "mimeType">,
  audience: "customer" | "agent",
): Promise<Blob> {
  const answer = await authorised(
    `/support/attachments/${encodeURIComponent(String(file.id))}`,
    { download: true, timeoutMs: DOWNLOAD_TIMEOUT_MS },
    // An expired session is treated as a visitor's here, so an agent's answers 404 too.
    {
      tokens: audience === "customer",
      looksExpired: (status) => status === 404,
    },
  );
  if (answer.status !== 200) throw failureOf(answer.status, answer.body);
  if (!(answer.body instanceof Blob)) throw new SupportError("server");
  const type = ALLOWED_TYPES.has(file.mimeType) ? file.mimeType : "application/octet-stream";
  return new Blob([answer.body], { type });
}

export async function agentTicket(): Promise<string> {
  const answer = await asAgent("/support/stream-ticket", { method: "POST", body: {} });
  return read<{ ticket: string }>(answer, hasTicket).ticket;
}

export function agentStreamUrl(ticket: string): string {
  return `${API_URL}/staff/support/stream?ticket=${encodeURIComponent(ticket)}`;
}
