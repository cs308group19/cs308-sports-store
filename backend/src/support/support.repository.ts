import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SupportEventBus } from './support.bus.js';
import { SupportClock } from './support.clock.js';
import {
  conversationSelect,
  type ConversationRecord,
  type EventRecord,
  eventSelect,
  listSelect,
  messageSelect,
  waitingSince,
} from './support.mapper.js';
import {
  autoCloseTime,
  ConversationStatus,
  isExpired,
  reopenCutoff,
  type SupportActor,
} from './support.rules.js';

export type SupportTransaction = Prisma.TransactionClient;

export interface StatusChange {
  id: bigint;
  from: ConversationStatus;
  to: ConversationStatus;
  /** Further conditions the row must still meet, such as who has it. */
  where?: Prisma.SupportConversationWhereInput;
  /** Columns that change along with the status. */
  data?: Prisma.SupportConversationUncheckedUpdateManyInput;
  actorType: SupportActor;
  actorId: string | null;
  at: Date;
}

/** The requests that any of these guest token hashes opens. */
export function guestScope(
  hashes: string[],
): Prisma.SupportConversationWhereInput {
  return {
    customerId: null,
    OR: [
      { guestToken: { in: hashes } },
      { guestTokens: { some: { tokenHash: { in: hashes } } } },
    ],
  };
}

/** Locks the customer's profile row, so their requests change one at a time. */
export async function lockCustomer(tx: SupportTransaction, customerId: string) {
  // NO KEY: rows that only refer to the profile, such as a new order, do not have to wait.
  await tx.$queryRaw`
    SELECT id FROM public.profiles WHERE id = ${customerId}::uuid FOR NO KEY UPDATE`;
}

/** Thrown inside a transaction when the row changed after it was read. */
export class StaleConversation extends Error {}

const ATTEMPTS = 3;

export function requestNotFound() {
  return new NotFoundException('Support request not found.');
}

/** SCRUM-47 and SCRUM-49. The support queries both sides share. */
@Injectable()
export class SupportRepository {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SupportEventBus) private readonly bus: SupportEventBus,
    @Inject(SupportClock) private readonly clock: SupportClock,
  ) {}

  /**
   * Runs a transaction, and runs it again if a concurrent change got in first (it throws
   * StaleConversation, which rolls everything back).
   */
  async transaction<T>(work: (tx: SupportTransaction) => Promise<T>) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.$transaction(work, {
          // Waiting for another request's lock counts towards the timeout.
          maxWait: 10_000,
          timeout: 15_000,
        });
      } catch (error) {
        if (!(error instanceof StaleConversation)) throw error;
        if (attempt === ATTEMPTS) {
          throw new ConflictException(
            'This request just changed. Please try again.',
          );
        }
      }
    }
  }

  /**
   * The only way a status changes: an update that applies only while the row is still in `from`
   * (and meets `where`), plus the event row, in the caller's transaction. Returns null, and
   * writes nothing, when the row no longer matches.
   */
  async changeStatus(
    tx: SupportTransaction,
    change: StatusChange,
  ): Promise<EventRecord | null> {
    const { id, from, to, actorType, actorId, at } = change;
    const { count } = await tx.supportConversation.updateMany({
      where: { ...change.where, id, status: from },
      data: { ...change.data, status: to, updatedAt: at },
    });
    if (count === 0) return null;
    return tx.supportConversationEvent.create({
      data: {
        conversationId: id,
        fromStatus: from,
        toStatus: to,
        actorType,
        actorId,
        createdAt: at,
      },
      select: eventSelect,
    });
  }

  /**
   * Closes the requests in `scope` that were solved seven days ago or more. There is no scheduled
   * job: every read and list calls this first.
   */
  async closeExpired(scope: Prisma.SupportConversationWhereInput) {
    const now = this.clock.now();
    const expired = {
      status: ConversationStatus.resolved,
      resolvedAt: { lte: reopenCutoff(now) },
    };
    const due = await this.prisma.supportConversation.findMany({
      where: { AND: [scope, expired] },
      select: { id: true, resolvedAt: true },
    });
    for (const { id, resolvedAt } of due) {
      const event = await this.transaction((tx) =>
        this.changeStatus(tx, {
          id,
          from: ConversationStatus.resolved,
          to: ConversationStatus.closed,
          where: { resolvedAt: expired.resolvedAt },
          data: { closedAt: autoCloseTime(resolvedAt as Date) },
          actorType: 'system',
          actorId: null,
          at: now,
        }),
      );
      // Null: someone else closed or reopened it between the two queries.
      if (event) {
        this.bus.publish({ kind: 'status', conversationId: id, event });
      }
    }
  }

  /** One request, closed first if its seven days are over. */
  async find(id: bigint): Promise<ConversationRecord | null> {
    const record = await this.read(id);
    if (
      !record ||
      !isExpired(record.status, record.resolvedAt, this.clock.now())
    ) {
      return record;
    }
    await this.closeExpired({ id });
    return this.read(id);
  }

  /** The request as it is now, with its messages and history, oldest first. */
  async detail(id: bigint) {
    const detail = await this.prisma.supportConversation.findUnique({
      where: { id },
      select: {
        ...conversationSelect,
        messages: { orderBy: { id: 'asc' }, select: messageSelect },
        events: { orderBy: { id: 'asc' }, select: eventSelect },
      },
    });
    if (!detail) throw requestNotFound();
    return detail;
  }

  async withPreview(id: bigint) {
    const record = await this.prisma.supportConversation.findUnique({
      where: { id },
      select: listSelect,
    });
    if (!record) throw requestNotFound();
    return record;
  }

  /** The history of one request, oldest first. */
  events(id: bigint): Promise<EventRecord[]> {
    return this.prisma.supportConversationEvent.findMany({
      where: { conversationId: id },
      orderBy: { id: 'asc' },
      select: eventSelect,
    });
  }

  /** Every waiting request, the one that has waited longest first. */
  async queue() {
    const rows = await this.prisma.supportConversation.findMany({
      where: { status: ConversationStatus.waiting },
      select: {
        ...listSelect,
        events: { orderBy: { id: 'asc' }, select: eventSelect },
      },
    });
    return rows
      .map((row) => ({
        ...row,
        waitingSince: waitingSince(row.events, row.createdAt),
      }))
      .sort(
        (a, b) =>
          a.waitingSince.getTime() - b.waitingSince.getTime() ||
          Number(a.id - b.id),
      );
  }

  /** 1 for the request that is next, null for one that is not waiting. */
  async queuePosition(record: {
    id: bigint;
    status: ConversationStatus;
  }): Promise<number | null> {
    if (record.status !== ConversationStatus.waiting) return null;
    const index = (await this.queue()).findIndex((row) => row.id === record.id);
    return index === -1 ? null : index + 1;
  }

  private read(id: bigint) {
    return this.prisma.supportConversation.findUnique({
      where: { id },
      select: conversationSelect,
    });
  }
}
