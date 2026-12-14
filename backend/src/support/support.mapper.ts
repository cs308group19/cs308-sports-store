import { catalogueId } from '../common/id.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { RallyMessageDto } from './support.dto.js';
import type { MediaCategory } from './support.files.js';
import type { SupportActor } from './support.rules.js';
import type {
  ConversationView,
  SenderType,
  SupportEventView,
  SupportMessageView,
} from './support.types.js';

/** Database rows to API views. No database calls. */
export const PREVIEW_LENGTH = 140;

export const conversationSelect = {
  id: true,
  customerId: true,
  guestToken: true,
  guestName: true,
  guestEmail: true,
  guestTokens: { select: { tokenHash: true } },
  assignedAgentId: true,
  status: true,
  claimedAt: true,
  closedAt: true,
  resolvedAt: true,
  lastMessageAt: true,
  createdAt: true,
  customer: { select: { fullName: true, email: true } },
  assignedAgent: { select: { fullName: true } },
} satisfies Prisma.SupportConversationSelect;

export const messageSelect = {
  id: true,
  senderType: true,
  body: true,
  createdAt: true,
  sender: { select: { fullName: true } },
  // Never the storage path: that stays on the server.
  attachments: {
    orderBy: { id: 'asc' },
    select: {
      id: true,
      fileName: true,
      mimeType: true,
      mediaCategory: true,
      sizeBytes: true,
    },
  },
} satisfies Prisma.SupportMessageSelect;

export const eventSelect = {
  id: true,
  fromStatus: true,
  toStatus: true,
  actorType: true,
  note: true,
  createdAt: true,
  actor: { select: { fullName: true } },
} satisfies Prisma.SupportConversationEventSelect;

/** A conversation with the first message a person wrote, for lists and previews. */
export const listSelect = {
  ...conversationSelect,
  messages: {
    where: { senderType: { not: 'context' } },
    orderBy: { id: 'asc' },
    take: 1,
    select: { body: true },
  },
} satisfies Prisma.SupportConversationSelect;

export type ConversationRecord = Prisma.SupportConversationGetPayload<{
  select: typeof conversationSelect;
}>;
export type ListRecord = Prisma.SupportConversationGetPayload<{
  select: typeof listSelect;
}>;
export type MessageRecord = Prisma.SupportMessageGetPayload<{
  select: typeof messageSelect;
}>;
export type EventRecord = Prisma.SupportConversationEventGetPayload<{
  select: typeof eventSelect;
}>;

/** Customers see agents by first name; agents see everyone by full name. */
export type Audience = 'customer' | 'agent';

export function firstName(fullName: string | undefined): string {
  return fullName?.trim().split(/\s+/)[0] || 'Support';
}

export function agentDisplayName(
  fullName: string | undefined,
  audience: Audience,
): string {
  return audience === 'customer'
    ? firstName(fullName)
    : (fullName ?? 'Support');
}

/** The name an agent sees for whoever asked, apart from the "Guest" label of the queue. */
export function requesterName(record: ConversationRecord): string {
  return record.customer?.fullName ?? record.guestName ?? 'Guest';
}

export function preview(text: string | undefined): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  // Cut by code point, so an emoji is never split in two.
  const characters = Array.from(flat);
  return characters.length <= PREVIEW_LENGTH
    ? flat
    : `${characters.slice(0, PREVIEW_LENGTH - 1).join('')}…`;
}

export function toConversationView(
  record: ConversationRecord,
  firstMessage: string | undefined,
): ConversationView {
  return {
    id: catalogueId(record.id),
    status: record.status,
    preview: preview(firstMessage),
    createdAt: record.createdAt.toISOString(),
    lastMessageAt: record.lastMessageAt.toISOString(),
    resolvedAt: record.resolvedAt?.toISOString() ?? null,
    closedAt: record.closedAt?.toISOString() ?? null,
  };
}

export function toMessageView(
  record: MessageRecord,
  audience: Audience,
  requester: string,
): SupportMessageView {
  const senderType = record.senderType as SenderType;
  let senderName: string | null = null;
  if (senderType === 'agent') {
    senderName = agentDisplayName(record.sender?.fullName, audience);
  } else if (audience === 'agent' && senderType !== 'context') {
    senderName = requester;
  }
  return {
    id: catalogueId(record.id),
    senderType,
    senderName,
    body: record.body,
    createdAt: record.createdAt.toISOString(),
    attachments: record.attachments.map((file) => ({
      id: catalogueId(file.id),
      fileName: file.fileName,
      mimeType: file.mimeType,
      category: file.mediaCategory as MediaCategory,
      sizeBytes: Number(file.sizeBytes),
    })),
  };
}

export function toEventView(
  record: EventRecord,
  audience: Audience,
  requester: string,
): SupportEventView {
  const actorType = record.actorType as SupportActor;
  let actorName: string | null = null;
  if (actorType === 'agent') {
    actorName = agentDisplayName(record.actor?.fullName, audience);
  } else if (audience === 'agent' && actorType !== 'system') {
    actorName = requester;
  }
  return {
    id: catalogueId(record.id),
    fromStatus: record.fromStatus,
    toStatus: record.toStatus,
    actorType,
    actorName,
    note: record.note,
    createdAt: record.createdAt.toISOString(),
  };
}

/** The Rally conversation as the plain text of one message. */
export function transcriptText(messages: RallyMessageDto[]): string {
  return messages
    .map(
      ({ role, content }) =>
        `${role === 'user' ? 'Customer' : 'Rally'}: ${content}`,
    )
    .join('\n\n');
}

/**
 * `events` must be oldest first, as the repository returns them. A line that changes no status,
 * such as "Linked to your account", does not restart the wait.
 */
export function waitingSince(events: EventRecord[], createdAt: Date): Date {
  return (
    events.findLast(
      (event) => event.toStatus === 'waiting' && event.fromStatus !== 'waiting',
    )?.createdAt ?? createdAt
  );
}

export function isReopened(events: EventRecord[]): boolean {
  return events.some(
    (event) => event.fromStatus === 'resolved' && event.toStatus === 'waiting',
  );
}

/** The agent who last did something to the request, for one that is waiting again. */
export function lastHandler(events: EventRecord[]): EventRecord | undefined {
  return events.findLast((event) => event.actorType === 'agent');
}
