import type { ConversationStatus } from '../generated/prisma/enums.js';
import type { OrderHistoryStatus } from '../orders/order-history.types.js';
import type { MediaCategory } from './support.files.js';
import type { OpeningState } from './support.hours.js';
import type { SupportActor } from './support.rules.js';

/** What the support API and its streams send. Ids follow `catalogueId`, dates are ISO 8601. */
export type SupportId = number | string;

export type SenderType = 'customer' | 'guest' | 'agent' | 'context';

/** SCRUM-48. A file of a message. Its bytes come from GET /api/support/attachments/:id. */
export interface SupportAttachmentView {
  id: SupportId;
  fileName: string;
  mimeType: string;
  category: MediaCategory;
  sizeBytes: number;
}

export interface SupportMessageView {
  id: SupportId;
  senderType: SenderType;
  /** For a customer: the agent's first name on agent messages, otherwise null. */
  senderName: string | null;
  body: string;
  createdAt: string;
  attachments: SupportAttachmentView[];
}

export interface SupportEventView {
  id: SupportId;
  fromStatus: ConversationStatus | null;
  toStatus: ConversationStatus;
  actorType: SupportActor;
  /** For a customer: the agent's first name on agent events, otherwise null. */
  actorName: string | null;
  note: string | null;
  createdAt: string;
}

export interface ConversationView {
  id: SupportId;
  status: ConversationStatus;
  /** The start of the first message a person wrote (not the Rally transcript). */
  preview: string;
  createdAt: string;
  lastMessageAt: string;
  resolvedAt: string | null;
  closedAt: string | null;
}

/** Where a request stands, beyond its own columns. */
export interface Standing {
  /** 1 is next. Null unless the request is waiting. */
  queuePosition: number | null;
  /** First name of the agent who has or had the request. Null while it is waiting. */
  agentName: string | null;
  /** First name of the agent who had a request that is waiting again. */
  lastHandledBy: string | null;
}

export interface ConversationList extends OpeningState {
  conversations: ConversationView[];
}

export interface CreatedConversation extends OpeningState {
  conversation: ConversationView;
  /** Only for a new guest request. It is shown once: the server stores its hash. */
  guestToken?: string;
  queuePosition: number | null;
}

export interface ConversationDetail extends OpeningState, Standing {
  conversation: ConversationView;
  messages: SupportMessageView[];
  events: SupportEventView[];
}

export interface PostedMessage extends OpeningState {
  message: SupportMessageView;
  conversation: ConversationView;
  queuePosition: number | null;
}

export interface QueueEntry {
  id: SupportId;
  /** The customer's name, or "Guest". */
  customerName: string;
  preview: string;
  /** When it last joined the queue: created, reopened or released. */
  waitingSince: string;
  waitingSeconds: number;
  isReopened: boolean;
  /** Full name of the agent who had it before. */
  lastHandledBy: string | null;
}

export interface ActiveEntry {
  id: SupportId;
  customerName: string;
  preview: string;
  claimedAt: string | null;
  lastMessageAt: string;
}

export interface AgentQueue extends OpeningState {
  /** Oldest first. */
  waiting: QueueEntry[];
  /** The requests in progress with this agent, first claimed first. */
  mine: ActiveEntry[];
}

export interface AgentConversationDetail extends OpeningState {
  conversation: ConversationView & { claimedAt: string | null };
  customer: {
    type: 'customer' | 'guest';
    name: string;
    email: string | null;
  };
  assignedAgent: { id: string; name: string } | null;
  /** Whether this agent may reply, release and resolve (while it is in progress). */
  isMine: boolean;
  queuePosition: number | null;
  lastHandledBy: string | null;
  messages: SupportMessageView[];
  events: SupportEventView[];
}

export interface AgentPostedMessage {
  message: SupportMessageView;
  conversation: ConversationView;
}

export interface StreamTicket {
  ticket: string;
  expiresInSeconds: number;
}

/** One row of the agents' history (SCRUM-116). */
export interface HistoryEntry {
  id: SupportId;
  status: ConversationStatus;
  customerType: 'customer' | 'guest';
  customerName: string;
  customerEmail: string | null;
  preview: string;
  /** Full name of whoever has it, or last had it. */
  agentName: string | null;
  createdAt: string;
  lastMessageAt: string;
}

export interface HistoryPage {
  /** Newest first. */
  conversations: HistoryEntry[];
  /** How many match the filters, over all pages. */
  total: number;
  page: number;
  pageSize: number;
}

export interface SupportAgent {
  id: string;
  name: string;
}

/** SCRUM-50. A signed-in customer's account, as an agent sees it next to the chat. */
export interface CustomerDetails {
  name: string;
  email: string;
  memberSince: string;
  cart: {
    items: {
      productId: string;
      name: string;
      /** The chosen size; left out for a line without one. */
      size?: string;
      quantity: number;
      /** What one costs now, after the product's discount. */
      price: number;
      lineTotal: number;
    }[];
    total: number;
  };
  /** The newest five. `status` is the delivery status. */
  orders: {
    id: number | string;
    orderNumber: string;
    placedAt: string;
    status: OrderHistoryStatus;
    total: number;
    items: { name: string; size?: string; quantity: number }[];
  }[];
  wishlist: {
    productId: number | string;
    name: string;
    price: number;
    inStock: boolean;
  }[];
}
