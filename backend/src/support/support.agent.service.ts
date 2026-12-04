import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { catalogueId } from '../common/id.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  type AttachmentRow,
  SupportAttachments,
} from './support.attachments.js';
import { SupportEventBus } from './support.bus.js';
import { SupportClock } from './support.clock.js';
import { describeFailure } from './support.error.filter.js';
import { checkFiles, type UploadedPart } from './support.files.js';
import { OpeningHours } from './support.hours.js';
import { SupportMailer } from './support.mailer.js';
import {
  firstName,
  isReopened,
  lastHandler,
  listSelect,
  messageSelect,
  preview,
  requesterName,
  toConversationView,
  toEventView,
  toMessageView,
} from './support.mapper.js';
import { messageLimitKey, SupportRateLimits } from './support.rate-limit.js';
import {
  requestNotFound,
  SupportRepository,
  type StatusChange,
  type SupportTransaction,
} from './support.repository.js';
import { ConversationStatus } from './support.rules.js';
import type {
  AgentConversationDetail,
  AgentPostedMessage,
  AgentQueue,
} from './support.types.js';

export const REPLY_EMAIL_INTERVAL_MS = 15 * 60_000;
export const ALREADY_TAKEN = 'Already taken';
export const NOT_YOURS = 'This request is not assigned to you.';
export const NOT_IN_PROGRESS = 'This request is not in progress.';

/**
 * SCRUM-49. The support agent's side. Every agent can read every request; only the agent who has
 * one can reply to it, release it and resolve it.
 */
@Injectable()
export class SupportAgentService {
  private readonly logger = new Logger('Support');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SupportRepository) private readonly requests: SupportRepository,
    @Inject(SupportEventBus) private readonly bus: SupportEventBus,
    @Inject(SupportClock) private readonly clock: SupportClock,
    @Inject(OpeningHours) private readonly hours: OpeningHours,
    @Inject(SupportRateLimits) private readonly limits: SupportRateLimits,
    @Inject(SupportMailer) private readonly mailer: SupportMailer,
    @Inject(SupportAttachments)
    private readonly attachments: SupportAttachments,
  ) {}

  /** The waiting requests, oldest wait first, and the ones this agent is working on. */
  async queue(agent: AuthUser): Promise<AgentQueue> {
    const waiting = await this.requests.queue();
    const mine = await this.prisma.supportConversation.findMany({
      where: { status: ConversationStatus.active, assignedAgentId: agent.id },
      orderBy: [{ claimedAt: 'asc' }, { id: 'asc' }],
      select: listSelect,
    });
    const now = this.clock.now();
    const queueName = (row: { customer: { fullName: string } | null }) =>
      row.customer?.fullName ?? 'Guest';
    return {
      waiting: waiting.map((row) => ({
        id: catalogueId(row.id),
        customerName: queueName(row),
        preview: preview(row.messages[0]?.body),
        waitingSince: row.waitingSince.toISOString(),
        waitingSeconds: Math.max(
          0,
          Math.floor((now.getTime() - row.waitingSince.getTime()) / 1000),
        ),
        isReopened: isReopened(row.events),
        lastHandledBy: lastHandler(row.events)?.actor?.fullName ?? null,
      })),
      mine: mine.map((row) => ({
        id: catalogueId(row.id),
        customerName: queueName(row),
        preview: preview(row.messages[0]?.body),
        claimedAt: row.claimedAt?.toISOString() ?? null,
        lastMessageAt: row.lastMessageAt.toISOString(),
      })),
      ...this.hours.state(now),
    };
  }

  async get(agent: AuthUser, id: bigint): Promise<AgentConversationDetail> {
    await this.require(id);
    return this.detail(agent, id);
  }

  /** Takes a waiting request. Of two agents at the same moment, exactly one gets it. */
  async claim(agent: AuthUser, id: bigint) {
    await this.require(id);
    const at = this.clock.now();
    await this.change(
      {
        id,
        from: ConversationStatus.waiting,
        to: ConversationStatus.active,
        data: { assignedAgentId: agent.id, claimedAt: at },
        actorType: 'agent',
        actorId: agent.id,
        at,
      },
      async () => ALREADY_TAKEN,
    );
    return this.detail(agent, id);
  }

  /** Puts a request the agent has back in the queue. */
  async release(agent: AuthUser, id: bigint) {
    await this.require(id);
    await this.change(
      {
        id,
        from: ConversationStatus.active,
        to: ConversationStatus.waiting,
        where: { assignedAgentId: agent.id },
        data: { assignedAgentId: null, claimedAt: null },
        actorType: 'agent',
        actorId: agent.id,
        at: this.clock.now(),
      },
      () => this.whyNotMine(id),
    );
    return this.detail(agent, id);
  }

  async resolve(agent: AuthUser, id: bigint) {
    await this.require(id);
    const at = this.clock.now();
    await this.change(
      {
        id,
        from: ConversationStatus.active,
        to: ConversationStatus.resolved,
        where: { assignedAgentId: agent.id },
        data: { resolvedAt: at },
        actorType: 'agent',
        actorId: agent.id,
        at,
      },
      () => this.whyNotMine(id),
    );
    return this.detail(agent, id);
  }

  /** SCRUM-48. Whether the agent could add a message with files here, without adding one. */
  async checkUpload(agent: AuthUser, id: bigint): Promise<void> {
    await this.requireMine(agent, id);
    this.limits.messageRoom(messageLimitKey({ userId: agent.id }));
  }

  async addMessage(
    agent: AuthUser,
    id: bigint,
    text: string,
    uploads?: UploadedPart[],
  ): Promise<AgentPostedMessage> {
    await this.requireMine(agent, id);
    const files = checkFiles(uploads);
    this.limits.message(messageLimitKey({ userId: agent.id }));

    const write = async (
      tx: SupportTransaction,
      attachments: AttachmentRow[],
    ) => {
      const at = this.clock.now();
      // Also locks the row: it cannot be released or closed before the message is saved.
      const { count } = await tx.supportConversation.updateMany({
        where: {
          id,
          status: ConversationStatus.active,
          assignedAgentId: agent.id,
        },
        data: { lastMessageAt: at, updatedAt: at },
      });
      if (count === 0) return null;
      return tx.supportMessage.create({
        data: {
          conversationId: id,
          senderType: 'agent',
          senderId: agent.id,
          body: text,
          createdAt: at,
          ...(attachments.length
            ? {
                attachments: {
                  create: attachments.map((row) => ({
                    ...row,
                    createdAt: at,
                  })),
                },
              }
            : {}),
        },
        select: messageSelect,
      });
    };
    const message = await this.attachments.keepWith(
      files,
      async (attachments) => {
        const saved = await this.requests.transaction((tx) =>
          write(tx, attachments),
        );
        // Looked up outside the transaction, which has ended by now. Throwing here also removes
        // the files.
        if (!saved) throw new ConflictException(await this.whyNotMine(id));
        return saved;
      },
    );

    const after = await this.requests.withPreview(id);
    const requester = requesterName(after);
    this.bus.publish({
      kind: 'message',
      conversationId: id,
      assignedAgentId: agent.id,
      requester,
      message,
    });
    await this.emailGuest(id, after, agent);
    return {
      message: toMessageView(message, 'agent', requester),
      conversation: toConversationView(after, after.messages[0]?.body),
    };
  }

  /**
   * SCRUM-116. Tells a guest by email that there is a reply: at most once every 15 minutes for a
   * request. The turn is claimed with a conditional update, so two replies at once send one
   * email, also after a restart. The reply is saved by now, so nothing here can fail it.
   */
  private async emailGuest(
    id: bigint,
    request: { customerId: string | null; guestEmail: string | null },
    agent: AuthUser,
  ) {
    const to = request.guestEmail;
    if (request.customerId !== null || !to) return;
    try {
      const at = this.clock.now();
      const due = new Date(at.getTime() - REPLY_EMAIL_INTERVAL_MS);
      const { count } = await this.prisma.supportConversation.updateMany({
        where: {
          id,
          customerId: null,
          OR: [
            { agentReplyEmailedAt: null },
            { agentReplyEmailedAt: { lte: due } },
          ],
        },
        data: { agentReplyEmailedAt: at },
      });
      if (count === 0) return;
      // Not awaited: the agent does not wait for the mail server.
      void this.mailer
        .agentReplied(id, to, firstName(agent.fullName))
        .then(async (sent) => {
          if (sent) return;
          // Nothing went out, so the next reply may try again.
          await this.prisma.supportConversation.updateMany({
            where: { id, agentReplyEmailedAt: at },
            data: { agentReplyEmailedAt: null },
          });
        })
        .catch((error: unknown) => this.logEmailFailure(id, error));
    } catch (error) {
      this.logEmailFailure(id, error);
    }
  }

  private logEmailFailure(id: bigint, error: unknown) {
    this.logger.warn(
      `The reply email of support request ${id} could not be recorded: ${describeFailure(error)}`,
    );
  }

  /** The request, closed first if it is due. Agents may know that an id does not exist. */
  private async require(id: bigint) {
    const record = await this.requests.find(id);
    if (!record) throw requestNotFound();
    return record;
  }

  /** The request, if it is in progress with this agent. */
  private async requireMine(agent: AuthUser, id: bigint) {
    const record = await this.require(id);
    if (
      record.status !== ConversationStatus.active ||
      record.assignedAgentId !== agent.id
    ) {
      throw new ConflictException(await this.whyNotMine(id));
    }
  }

  /** One status change and its event, or a 409 when the row is no longer as it must be. */
  private async change(change: StatusChange, refusal: () => Promise<string>) {
    const event = await this.requests.transaction((tx) =>
      this.requests.changeStatus(tx, change),
    );
    if (!event) throw new ConflictException(await refusal());
    this.bus.publish({ kind: 'status', conversationId: change.id, event });
  }

  private async whyNotMine(id: bigint) {
    const record = await this.requests.find(id);
    return record?.status === ConversationStatus.active
      ? NOT_YOURS
      : NOT_IN_PROGRESS;
  }

  private async detail(
    agent: AuthUser,
    id: bigint,
  ): Promise<AgentConversationDetail> {
    const record = await this.requests.detail(id);
    const requester = requesterName(record);
    const first = record.messages.find((row) => row.senderType !== 'context');
    const waiting = record.status === ConversationStatus.waiting;
    return {
      conversation: {
        ...toConversationView(record, first?.body),
        claimedAt: record.claimedAt?.toISOString() ?? null,
      },
      customer: record.customer
        ? {
            type: 'customer',
            name: record.customer.fullName,
            email: record.customer.email,
          }
        : { type: 'guest', name: requester, email: record.guestEmail },
      assignedAgent:
        record.assignedAgentId && record.assignedAgent
          ? {
              id: record.assignedAgentId,
              name: record.assignedAgent.fullName,
            }
          : null,
      isMine: record.assignedAgentId === agent.id,
      queuePosition: await this.requests.queuePosition(record),
      lastHandledBy: waiting
        ? (lastHandler(record.events)?.actor?.fullName ?? null)
        : null,
      messages: record.messages.map((row) =>
        toMessageView(row, 'agent', requester),
      ),
      events: record.events.map((row) => toEventView(row, 'agent', requester)),
      ...this.hours.state(this.clock.now()),
    };
  }
}
