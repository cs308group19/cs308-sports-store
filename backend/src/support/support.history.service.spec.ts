import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SupportClock } from './support.clock.js';
import type { HistoryQueryDto } from './support.dto.js';
import {
  HISTORY_PAGE_SIZE,
  SupportHistoryService,
} from './support.history.service.js';
import { OpeningHours } from './support.hours.js';
import type { SupportRepository } from './support.repository.js';

/**
 * SCRUM-60. Unit tests for the support agents' request history (SCRUM-116): the filters it sends
 * to the database, the paging and how each row is shown.
 */
const AGENT_ID = '7d3c2a10-5b1e-4c2f-9a8d-0e6f1b2c3d4e';
const CREATED = new Date('2026-12-02T08:30:00.000Z');
const LAST = new Date('2026-12-02T09:15:00.000Z');

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 1n,
    status: 'active',
    customer: { fullName: 'Ada Yilmaz', email: 'ada@example.com' },
    guestName: null,
    guestEmail: null,
    assignedAgent: { fullName: 'Selin Kaya' },
    messages: [{ body: 'Where is my order?' }],
    events: [],
    createdAt: CREATED,
    lastMessageAt: LAST,
    ...overrides,
  };
}

function setup(rows: unknown[] = [], total = rows.length) {
  const calls: string[] = [];
  const prisma = {
    supportConversation: {
      count: vi.fn(async () => {
        calls.push('count');
        return total;
      }),
      findMany: vi.fn(async () => {
        calls.push('findMany');
        return rows;
      }),
    },
    profile: { findMany: vi.fn() },
  };
  const requests = {
    closeExpired: vi.fn(async () => {
      calls.push('closeExpired');
    }),
  };
  // Istanbul has no daylight saving, so a day there always starts at 21:00 UTC the day before.
  const hours = new OpeningHours('1-7 09:00-18:00', 'Europe/Istanbul');
  const service = new SupportHistoryService(
    prisma as unknown as PrismaService,
    requests as unknown as SupportRepository,
    { now: () => LAST } as SupportClock,
    hours,
  );
  const where = () =>
    (
      prisma.supportConversation.findMany.mock.calls[0] as unknown as [
        { where: { AND: unknown[] } },
      ]
    )[0].where;
  return { prisma, requests, service, calls, where };
}

describe('SupportHistoryService.list (SCRUM-60)', () => {
  it('refuses a "from" date after the "to" date with 400 and reads nothing', async () => {
    const { service, prisma, requests } = setup();

    await expect(
      service.list({ from: '2026-12-03', to: '2026-12-01' }),
    ).rejects.toThrow(BadRequestException);

    expect(requests.closeExpired).not.toHaveBeenCalled();
    expect(prisma.supportConversation.findMany).not.toHaveBeenCalled();
  });

  it('closes expired requests before it counts and lists, so the statuses are current', async () => {
    const { service, calls, requests } = setup();

    await service.list({});

    expect(requests.closeExpired).toHaveBeenCalledWith({});
    expect(calls[0]).toBe('closeExpired');
    expect(calls.slice(1).sort()).toEqual(['count', 'findMany']);
  });

  it('lists every request newest first, 25 on the first page, with no filters', async () => {
    const { service, prisma } = setup();

    await service.list({});

    expect(prisma.supportConversation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [] },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 0,
        take: HISTORY_PAGE_SIZE,
      }),
    );
    expect(prisma.supportConversation.count).toHaveBeenCalledWith({
      where: { AND: [] },
    });
  });

  it.each([
    [1, 0],
    [2, 25],
    [4, 75],
  ])('skips the earlier pages on page %i', async (page, skip) => {
    const { service, prisma } = setup();

    const result = await service.list({ page });

    expect(prisma.supportConversation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip, take: 25 }),
    );
    expect(result).toMatchObject({ page, pageSize: 25 });
  });

  it('filters by status', async () => {
    const { service, where } = setup();

    await service.list({ status: 'resolved' } as HistoryQueryDto);

    expect(where()).toEqual({ AND: [{ status: 'resolved' }] });
  });

  it('turns from and to into whole days in the support time zone', async () => {
    const { service, where } = setup();

    await service.list({ from: '2026-12-01', to: '2026-12-03' });

    expect(where()).toEqual({
      AND: [
        { createdAt: { gte: new Date('2026-11-30T21:00:00.000Z') } },
        { createdAt: { lt: new Date('2026-12-03T21:00:00.000Z') } },
      ],
    });
  });

  it('accepts the same day as from and to and covers that whole day', async () => {
    const { service, where } = setup();

    await service.list({ from: '2026-12-02', to: '2026-12-02' });

    expect(where()).toEqual({
      AND: [
        { createdAt: { gte: new Date('2026-12-01T21:00:00.000Z') } },
        { createdAt: { lt: new Date('2026-12-02T21:00:00.000Z') } },
      ],
    });
  });

  it('filters by any agent who acted on the request, not only the one who has it now', async () => {
    const { service, where } = setup();

    await service.list({ agentId: AGENT_ID });

    expect(where()).toEqual({
      AND: [{ events: { some: { actorType: 'agent', actorId: AGENT_ID } } }],
    });
  });

  it('searches customer and guest names and emails, ignoring case, with % and _ taken literally', async () => {
    const { service, where } = setup();

    await service.list({ q: '50%_off' });

    const match = { contains: '50\\%\\_off', mode: 'insensitive' };
    expect(where()).toEqual({
      AND: [
        {
          OR: [
            {
              customer: {
                is: { OR: [{ fullName: match }, { email: match }] },
              },
            },
            { guestName: match },
            { guestEmail: match },
          ],
        },
      ],
    });
  });

  it('requires every given filter to match at once', async () => {
    const { service, where } = setup();

    await service.list({
      status: 'closed',
      from: '2026-12-01',
      to: '2026-12-02',
      agentId: AGENT_ID,
      q: 'ada',
    } as HistoryQueryDto);

    expect(where().AND).toHaveLength(5);
  });

  it('shows a customer request with the agent who has it', async () => {
    const { service } = setup([row()], 1);

    const page = await service.list({});

    expect(page).toEqual({
      conversations: [
        {
          id: 1,
          status: 'active',
          customerType: 'customer',
          customerName: 'Ada Yilmaz',
          customerEmail: 'ada@example.com',
          preview: 'Where is my order?',
          agentName: 'Selin Kaya',
          createdAt: '2026-12-02T08:30:00.000Z',
          lastMessageAt: '2026-12-02T09:15:00.000Z',
        },
      ],
      total: 1,
      page: 1,
      pageSize: 25,
    });
  });

  it('shows a guest request with the agent who last acted on it once nobody has it', async () => {
    const guest = row({
      status: 'resolved',
      customer: null,
      guestName: 'Mert',
      guestEmail: 'mert@example.com',
      assignedAgent: null,
      events: [{ actor: { fullName: 'Deniz Acar' } }],
    });
    const { service } = setup([guest]);

    const [shown] = (await service.list({})).conversations;

    expect(shown).toMatchObject({
      customerType: 'guest',
      customerName: 'Mert',
      customerEmail: 'mert@example.com',
      agentName: 'Deniz Acar',
    });
  });

  it('falls back to "Guest", no agent and an empty preview when those are missing', async () => {
    const bare = row({
      customer: null,
      guestName: null,
      guestEmail: 'anon@example.com',
      assignedAgent: null,
      events: [],
      messages: [],
    });
    const { service } = setup([bare]);

    const [shown] = (await service.list({})).conversations;

    expect(shown).toMatchObject({
      customerName: 'Guest',
      agentName: null,
      preview: '',
    });
  });

  it('keeps an id above the safe JavaScript integer range exact, as a string', async () => {
    const { service } = setup([row({ id: 9007199254740993n })]);

    const [shown] = (await service.list({})).conversations;

    expect(shown.id).toBe('9007199254740993');
  });

  it('returns the total of all matching requests, not only this page', async () => {
    const { service } = setup([row()], 61);

    const page = await service.list({ page: 3 });

    expect(page.total).toBe(61);
    expect(page.conversations).toHaveLength(1);
  });
});

describe('SupportHistoryService.agents (SCRUM-60)', () => {
  it('offers support agents and anyone who has handled a request, sorted by name', async () => {
    const { service, prisma } = setup();
    prisma.profile.findMany.mockResolvedValue([
      { id: 'a1', fullName: 'Deniz Acar' },
      { id: 'a2', fullName: 'Selin Kaya' },
    ]);

    const agents = await service.agents();

    expect(agents).toEqual([
      { id: 'a1', name: 'Deniz Acar' },
      { id: 'a2', name: 'Selin Kaya' },
    ]);
    expect(prisma.profile.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { role: 'support_agent' },
          { supportEvents: { some: { actorType: 'agent' } } },
        ],
      },
      orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
      select: { id: true, fullName: true },
    });
  });
});
