import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { UserRole } from '../auth/roles.js';
import { catalogueId } from '../common/id.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SupportEventBus } from './support.bus.js';
import { SupportClock } from './support.clock.js';
import type { CreateConversationDto } from './support.dto.js';
import { OpeningHours } from './support.hours.js';
import { GuestLinks, isLinkExpired } from './support.link.js';
import { SupportMailer } from './support.mailer.js';
import {
  agentDisplayName,
  type ConversationRecord,
  type EventRecord,
  lastHandler,
  listSelect,
  messageSelect,
  requesterName,
  toConversationView,
  toEventView,
  toMessageView,
  transcriptText,
  eventSelect,
} from './support.mapper.js';
import { messageLimitKey, SupportRateLimits } from './support.rate-limit.js';
import {
  guestScope,
  requestNotFound,
  StaleConversation,
  SupportRepository,
  type SupportTransaction,
} from './support.repository.js';
import {
  checkTransition,
  ConversationStatus,
  OPEN_STATUSES,
  reopenCutoff,
} from './support.rules.js';
import { StreamTickets, TICKET_LIFETIME_MS } from './support.ticket.js';
import {
  generateGuestToken,
  hashGuestToken,
  matchingHash,
  storedHashes,
} from './support.token.js';
import type {
  ConversationDetail,
  ConversationList,
  CreatedConversation,
  PostedMessage,
  Standing,
  StreamTicket,
} from './support.types.js';

/** Who is asking: the session, if any, and the support tokens the browser sent. */
export interface SupportCaller {
  user?: AuthUser;
  tokenHashes: string[];
  ip?: string;
}

/** How the caller proved a request is theirs. */
type Access =
  | { actorType: 'customer'; actorId: string }
  | {
      actorType: 'guest';
      actorId: null;
      /** The token that matched. */
      tokenHash: string;
      /** The same for every token of the request, so more tokens give no more messages. */
      limitHash: string;
    };

const CLOSED_MESSAGE = 'This request is closed.';
export const LINK_EXPIRED_MESSAGE = 'This link has expired.';
export const LINK_MOVED_MESSAGE =
  'This request now belongs to an account. Sign in to see it.';
/** Tokens given by the emailed link that a request keeps. The oldest ones stop working first. */
export const MAX_LINK_TOKENS = 20;

/**
 * The signed-in customer, or null. Staff are not customers here: on these routes they have only
 * what a guest has.
 */
function customerOf(caller: SupportCaller): AuthUser | null {
  return caller.user?.role === UserRole.customer ? caller.user : null;
}

function accessTo(
  caller: SupportCaller,
  record: {
    customerId: string | null;
    guestToken: string | null;
    guestTokens: { tokenHash: string }[];
  },
): Access | null {
  const customer = customerOf(caller);
  if (customer && record.customerId === customer.id) {
    return { actorType: 'customer', actorId: customer.id };
  }
  const tokenHash = matchingHash(caller.tokenHashes, storedHashes(record));
  return tokenHash
    ? {
        actorType: 'guest',
        actorId: null,
        tokenHash,
        limitHash: record.guestToken ?? tokenHash,
      }
    : null;
}

/** Locks the customer's profile row, so their requests are created and reopened one at a time. */
async function lockCustomer(tx: SupportTransaction, customerId: string) {
  // NO KEY: rows that only refer to the profile, such as a new order, do not have to wait.
  await tx.$queryRaw`
    SELECT id FROM public.profiles WHERE id = ${customerId}::uuid FOR NO KEY UPDATE`;
}

/** SCRUM-47. What a customer or a guest can do with their own support requests. */
@Injectable()
export class SupportService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SupportRepository) private readonly requests: SupportRepository,
    @Inject(SupportEventBus) private readonly bus: SupportEventBus,
    @Inject(SupportClock) private readonly clock: SupportClock,
    @Inject(OpeningHours) private readonly hours: OpeningHours,
    @Inject(SupportRateLimits) private readonly limits: SupportRateLimits,
    @Inject(StreamTickets) private readonly tickets: StreamTickets,
    @Inject(GuestLinks) private readonly links: GuestLinks,
    @Inject(SupportMailer) private readonly mailer: SupportMailer,
  ) {}

  /**
   * Starts a request, or returns the one the caller is still waiting on (`created: false`, and
   * the new message is not added to it).
   */
  async create(
    caller: SupportCaller,
    body: CreateConversationDto,
  ): Promise<{ created: boolean; response: CreatedConversation }> {
    const customer = customerOf(caller);
    if (customer && (body.name != null || body.email != null)) {
      throw new BadRequestException(
        'name and email come from your account: do not send them.',
      );
    }
    if (!customer && (!body.name || !body.email)) {
      throw new BadRequestException(
        'name and email are required when you are not signed in as a customer.',
      );
    }
    const token = customer ? null : generateGuestToken();
    const own = customer
      ? { customerId: customer.id }
      : guestScope(caller.tokenHashes);

    const result = await this.requests.transaction(async (tx) => {
      if (customer) await lockCustomer(tx, customer.id);
      if (customer || caller.tokenHashes.length > 0) {
        const open = await tx.supportConversation.findFirst({
          where: { ...own, status: { in: [...OPEN_STATUSES] } },
          orderBy: { id: 'desc' },
          select: { id: true },
        });
        if (open) return { id: open.id, event: null };
      }

      if (!customer) this.limits.guestCreation(caller.ip);
      this.limits.message(
        messageLimitKey({ userId: customer?.id, ip: caller.ip }),
      );

      const at = this.clock.now();
      const { id } = await tx.supportConversation.create({
        data: {
          ...(customer
            ? { customerId: customer.id }
            : {
                guestToken: hashGuestToken(token as string),
                guestName: body.name,
                guestEmail: body.email,
              }),
          status: ConversationStatus.waiting,
          lastMessageAt: at,
          createdAt: at,
          updatedAt: at,
        },
        select: { id: true },
      });
      const event = await tx.supportConversationEvent.create({
        data: {
          conversationId: id,
          toStatus: ConversationStatus.waiting,
          actorType: customer ? 'customer' : 'guest',
          actorId: customer?.id ?? null,
          createdAt: at,
        },
        select: eventSelect,
      });
      if (body.rallyTranscript?.length) {
        await tx.supportMessage.create({
          data: {
            conversationId: id,
            senderType: 'context',
            body: transcriptText(body.rallyTranscript),
            createdAt: at,
          },
        });
      }
      await tx.supportMessage.create({
        data: {
          conversationId: id,
          senderType: customer ? 'customer' : 'guest',
          senderId: customer?.id ?? null,
          body: body.message,
          createdAt: at,
        },
      });
      return { id, event };
    });

    if (result.event) {
      this.publishStatus(result.id, result.event);
      // Not awaited: a slow mail server must not hold up the chat. It never throws.
      if (!customer) {
        void this.mailer.requestReceived(result.id, body.email as string);
      }
    }
    const record = await this.requests.withPreview(result.id);
    return {
      created: result.event !== null,
      response: {
        conversation: toConversationView(record, record.messages[0]?.body),
        ...(result.event && token ? { guestToken: token } : {}),
        queuePosition: await this.requests.queuePosition(record),
        ...this.openingState(),
      },
    };
  }

  /** A customer's own requests, or the ones a guest's tokens open. Newest first. */
  async list(caller: SupportCaller): Promise<ConversationList> {
    const customer = customerOf(caller);
    const own = customer
      ? { customerId: customer.id }
      : guestScope(caller.tokenHashes);
    let rows: Awaited<ReturnType<typeof this.listRows>> = [];
    if (customer || caller.tokenHashes.length > 0) {
      await this.requests.closeExpired(own);
      rows = await this.listRows(own);
    }
    return {
      conversations: rows.map((row) =>
        toConversationView(row, row.messages[0]?.body),
      ),
      ...this.openingState(),
    };
  }

  async get(caller: SupportCaller, id: bigint): Promise<ConversationDetail> {
    await this.requireAccess(caller, id);
    return this.detail(id);
  }

  /** Adds a message. A reply to a solved request, within seven days, puts it back in the queue. */
  async addMessage(
    caller: SupportCaller,
    id: bigint,
    text: string,
  ): Promise<PostedMessage> {
    const { record, access } = await this.requireAccess(caller, id);
    if (record.status === ConversationStatus.closed) {
      throw new ConflictException(CLOSED_MESSAGE);
    }
    this.limits.message(
      messageLimitKey(
        access.actorType === 'customer'
          ? { userId: access.actorId }
          : { tokenHash: access.limitHash },
      ),
    );

    const saved = await this.requests.transaction(async (tx) => {
      if (access.actorType === 'customer') {
        await lockCustomer(tx, access.actorId);
      }
      const current = await tx.supportConversation.findUnique({
        where: { id },
        select: { status: true, resolvedAt: true },
      });
      if (!current) throw requestNotFound();
      if (current.status === ConversationStatus.closed) {
        throw new ConflictException(CLOSED_MESSAGE);
      }

      const at = this.clock.now();
      let event: EventRecord | null = null;
      if (current.status === ConversationStatus.resolved) {
        const check = checkTransition({
          action: 'reopen',
          from: current.status,
          actor: access.actorType,
          resolvedAt: current.resolvedAt,
          now: at,
        });
        if (!check.allowed) throw new ConflictException(CLOSED_MESSAGE);
        if (access.actorType === 'customer') {
          await this.refuseSecondOpenRequest(tx, access.actorId, id);
        }
        event = await this.requests.changeStatus(tx, {
          id,
          from: current.status,
          to: check.to,
          where: { resolvedAt: { gt: reopenCutoff(at) } },
          data: {
            assignedAgentId: null,
            claimedAt: null,
            resolvedAt: null,
            lastMessageAt: at,
          },
          actorType: access.actorType,
          actorId: access.actorId,
          at,
        });
        if (!event) throw new StaleConversation();
      } else {
        // Also locks the row: it cannot be closed or solved before the message is saved.
        const { count } = await tx.supportConversation.updateMany({
          where: { id, status: current.status },
          data: { lastMessageAt: at, updatedAt: at },
        });
        if (count === 0) throw new StaleConversation();
      }

      const message = await tx.supportMessage.create({
        data: {
          conversationId: id,
          senderType: access.actorType,
          senderId: access.actorId,
          body: text,
          createdAt: at,
        },
        select: messageSelect,
      });
      const row = await tx.supportConversation.findUnique({
        where: { id },
        select: { assignedAgentId: true },
      });
      return { message, event, assignedAgentId: row?.assignedAgentId ?? null };
    });

    const after = await this.requests.withPreview(id);
    const requester = requesterName(after);
    if (saved.event) this.publishStatus(id, saved.event);
    this.bus.publish({
      kind: 'message',
      conversationId: id,
      assignedAgentId: saved.assignedAgentId,
      requester,
      message: saved.message,
    });
    return {
      message: toMessageView(saved.message, 'customer', requester),
      conversation: toConversationView(after, after.messages[0]?.body),
      queuePosition: await this.requests.queuePosition(after),
      ...this.openingState(),
    };
  }

  /** Cancels a waiting or active request, or accepts the answer of a solved one. */
  async close(caller: SupportCaller, id: bigint): Promise<ConversationDetail> {
    const { access } = await this.requireAccess(caller, id);
    const event = await this.requests.transaction(async (tx) => {
      const current = await tx.supportConversation.findUnique({
        where: { id },
        select: { status: true },
      });
      if (!current) throw requestNotFound();
      const at = this.clock.now();
      const check = checkTransition({
        action: 'close',
        from: current.status,
        actor: access.actorType,
        now: at,
      });
      if (!check.allowed) throw new ConflictException(CLOSED_MESSAGE);
      const changed = await this.requests.changeStatus(tx, {
        id,
        from: current.status,
        to: check.to,
        data: { closedAt: at },
        actorType: access.actorType,
        actorId: access.actorId,
        at,
      });
      if (!changed) throw new StaleConversation();
      return changed;
    });
    this.publishStatus(id, event);
    return this.detail(id);
  }

  /**
   * The emailed link of a guest request. A right signature gives this browser a token of its own,
   * stored as a hash beside the others, and from then on it is an ordinary guest.
   */
  async openLink(
    caller: SupportCaller,
    id: bigint,
    signature: string,
  ): Promise<{ guestToken: string | null }> {
    this.limits.linkOpening(caller.ip);
    // The same answer as for a request that does not exist, so ids cannot be probed.
    if (!this.links.verify(id, signature)) throw requestNotFound();
    const record = await this.requests.find(id);
    // Only guest requests have an address, and only they have links.
    if (!record?.guestEmail) throw requestNotFound();
    if (record.customerId !== null) {
      if (customerOf(caller)?.id === record.customerId) {
        return { guestToken: null };
      }
      throw new GoneException(LINK_MOVED_MESSAGE);
    }
    if (isLinkExpired(record.closedAt, this.clock.now())) {
      throw new GoneException(LINK_EXPIRED_MESSAGE);
    }
    if (matchingHash(caller.tokenHashes, storedHashes(record))) {
      return { guestToken: null };
    }

    const token = generateGuestToken();
    await this.requests.transaction(async (tx) => {
      const at = this.clock.now();
      // Also locks the row: it cannot move to an account while the token is added.
      const { count } = await tx.supportConversation.updateMany({
        where: { id, customerId: null },
        data: { updatedAt: at },
      });
      if (count === 0) throw new GoneException(LINK_MOVED_MESSAGE);
      await tx.supportGuestToken.create({
        data: {
          conversationId: id,
          tokenHash: hashGuestToken(token),
          createdAt: at,
        },
      });
      const old = await tx.supportGuestToken.findMany({
        where: { conversationId: id },
        orderBy: { id: 'desc' },
        skip: MAX_LINK_TOKENS,
        select: { id: true },
      });
      if (old.length > 0) {
        await tx.supportGuestToken.deleteMany({
          where: { id: { in: old.map((row) => row.id) } },
        });
      }
    });
    return { guestToken: token };
  }

  /** A ticket for one of the caller's streams: a conversation, or the agent's own. */
  async streamTicket(
    caller: SupportCaller,
    conversationId: bigint | null,
  ): Promise<StreamTicket> {
    const issued = (ticket: string) => ({
      ticket,
      expiresInSeconds: TICKET_LIFETIME_MS / 1000,
    });
    if (conversationId === null) {
      if (!caller.user) {
        throw new UnauthorizedException(
          'Sign in as a support agent, or send a conversationId.',
        );
      }
      if (caller.user.role !== UserRole.support_agent) {
        throw new ForbiddenException(
          'Only support agents have a stream without a conversationId.',
        );
      }
      return issued(
        this.tickets.issue({ kind: 'agent', userId: caller.user.id }),
      );
    }
    const { access } = await this.requireAccess(caller, conversationId);
    const id = conversationId.toString();
    return issued(
      this.tickets.issue(
        access.actorType === 'customer'
          ? { kind: 'customer', userId: access.actorId, conversationId: id }
          : {
              kind: 'guest',
              proof: this.tickets.guestProof(access.tokenHash),
              conversationId: id,
            },
      ),
    );
  }

  /** Queue position and agent names, as a customer sees them. */
  standing(
    record: ConversationRecord,
    events: EventRecord[],
    queuePosition: number | null,
  ): Standing {
    const waiting = record.status === ConversationStatus.waiting;
    const previous = waiting ? lastHandler(events) : undefined;
    return {
      queuePosition,
      agentName:
        !waiting && record.assignedAgent
          ? agentDisplayName(record.assignedAgent.fullName, 'customer')
          : null,
      lastHandledBy: previous
        ? agentDisplayName(previous.actor?.fullName, 'customer')
        : null,
    };
  }

  openingState() {
    return this.hours.state(this.clock.now());
  }

  /**
   * The request, if it is the caller's. Someone else's and one that does not exist both answer
   * 404, so ids cannot be probed.
   */
  private async requireAccess(caller: SupportCaller, id: bigint) {
    const owner = await this.prisma.supportConversation.findUnique({
      where: { id },
      select: {
        customerId: true,
        guestToken: true,
        guestTokens: { select: { tokenHash: true } },
      },
    });
    const access = owner && accessTo(caller, owner);
    if (!access) throw requestNotFound();
    // Read only now, so a stranger's request cannot even trigger the lazy close.
    const record = await this.requests.find(id);
    if (!record) throw requestNotFound();
    return { record, access };
  }

  /** A customer with a newer open request continues there instead of reopening an old one. */
  private async refuseSecondOpenRequest(
    tx: SupportTransaction,
    customerId: string,
    id: bigint,
  ) {
    const open = await tx.supportConversation.findFirst({
      where: {
        customerId,
        id: { not: id },
        status: { in: [...OPEN_STATUSES] },
      },
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    if (open) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        message: 'You already have an open request. Continue there.',
        error: 'Conflict',
        openConversationId: catalogueId(open.id),
      });
    }
  }

  private listRows(where: Prisma.SupportConversationWhereInput) {
    return this.prisma.supportConversation.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: listSelect,
    });
  }

  private async detail(id: bigint): Promise<ConversationDetail> {
    const record = await this.requests.detail(id);
    const requester = requesterName(record);
    const first = record.messages.find((row) => row.senderType !== 'context');
    return {
      conversation: toConversationView(record, first?.body),
      messages: record.messages.map((row) =>
        toMessageView(row, 'customer', requester),
      ),
      events: record.events.map((row) =>
        toEventView(row, 'customer', requester),
      ),
      ...this.standing(
        record,
        record.events,
        await this.requests.queuePosition(record),
      ),
      ...this.openingState(),
    };
  }

  private publishStatus(conversationId: bigint, event: EventRecord) {
    this.bus.publish({ kind: 'status', conversationId, event });
  }
}
