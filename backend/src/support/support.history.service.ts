import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { catalogueId } from '../common/id.js';
import { escapeLike } from '../common/like.js';
import type { Prisma } from '../generated/prisma/client.js';
import { UserRole } from '../auth/roles.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SupportClock } from './support.clock.js';
import type { HistoryQueryDto } from './support.dto.js';
import { OpeningHours } from './support.hours.js';
import { eventSelect, listSelect, preview } from './support.mapper.js';
import { SupportRepository } from './support.repository.js';
import type { HistoryPage, SupportAgent } from './support.types.js';

export const HISTORY_PAGE_SIZE = 25;

/** A request with its first message and the last thing an agent did to it. */
const historySelect = {
  ...listSelect,
  events: {
    where: { actorType: 'agent' },
    orderBy: { id: 'desc' },
    take: 1,
    select: eventSelect,
  },
} satisfies Prisma.SupportConversationSelect;

/** SCRUM-116. Every request, for the support agents. */
@Injectable()
export class SupportHistoryService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SupportRepository) private readonly requests: SupportRepository,
    @Inject(SupportClock) private readonly clock: SupportClock,
    @Inject(OpeningHours) private readonly hours: OpeningHours,
  ) {}

  /** Newest first, 25 a page. All filters are optional and must all match. */
  async list(query: HistoryQueryDto): Promise<HistoryPage> {
    if (query.from && query.to && query.from > query.to) {
      throw new BadRequestException('from must not be after to.');
    }
    // Listing closes what is due, so the statuses (and their filter) are current.
    await this.requests.closeExpired({});
    const where = this.filters(query);
    const page = query.page ?? 1;
    const [total, rows] = await Promise.all([
      this.prisma.supportConversation.count({ where }),
      this.prisma.supportConversation.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * HISTORY_PAGE_SIZE,
        take: HISTORY_PAGE_SIZE,
        select: historySelect,
      }),
    ]);
    return {
      conversations: rows.map((row) => ({
        id: catalogueId(row.id),
        status: row.status,
        customerType: row.customer ? 'customer' : 'guest',
        customerName: row.customer?.fullName ?? row.guestName ?? 'Guest',
        customerEmail: row.customer?.email ?? row.guestEmail,
        preview: preview(row.messages[0]?.body),
        // Who has it, or else who last had it.
        agentName:
          row.assignedAgent?.fullName ?? row.events[0]?.actor?.fullName ?? null,
        createdAt: row.createdAt.toISOString(),
        lastMessageAt: row.lastMessageAt.toISOString(),
      })),
      total,
      page,
      pageSize: HISTORY_PAGE_SIZE,
    };
  }

  /** The agents the history can be filtered by: today's, and whoever has handled a request. */
  async agents(): Promise<SupportAgent[]> {
    const profiles = await this.prisma.profile.findMany({
      where: {
        OR: [
          { role: UserRole.support_agent },
          { supportEvents: { some: { actorType: 'agent' } } },
        ],
      },
      orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
      select: { id: true, fullName: true },
    });
    return profiles.map(({ id, fullName }) => ({ id, name: fullName }));
  }

  private filters({
    status,
    from,
    to,
    agentId,
    q,
  }: HistoryQueryDto): Prisma.SupportConversationWhereInput {
    const all: Prisma.SupportConversationWhereInput[] = [];
    if (status) all.push({ status });
    // Whole days in the support team's time zone, by when the request was created.
    if (from) all.push({ createdAt: { gte: this.hours.startOfDay(from) } });
    if (to) all.push({ createdAt: { lt: this.hours.startOfDay(to, 1) } });
    // Anyone who claimed, released or solved it, also after it moved on to someone else.
    if (agentId) {
      all.push({
        events: { some: { actorType: 'agent', actorId: agentId } },
      });
    }
    if (q) {
      const match = {
        contains: escapeLike(q),
        mode: 'insensitive' as const,
      };
      all.push({
        OR: [
          { customer: { is: { OR: [{ fullName: match }, { email: match }] } } },
          { guestName: match },
          { guestEmail: match },
        ],
      });
    }
    return { AND: all };
  }
}
