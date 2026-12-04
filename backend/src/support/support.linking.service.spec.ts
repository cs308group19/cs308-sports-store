import { Logger } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SupabaseAdminService } from '../supabase/supabase-admin.service.js';
import type { SupportEventBus } from './support.bus.js';
import type { SupportClock } from './support.clock.js';
import {
  LINKED_NOTE,
  SupportLinkingService,
} from './support.linking.service.js';
import { guestScope, type SupportRepository } from './support.repository.js';

/**
 * SCRUM-60. Unit tests for moving a guest's support requests to the account they sign in to
 * (SCRUM-116). A request moves only with a token from this browser AND the account's confirmed
 * address, so signing up with someone else's address never opens their conversations.
 */
const CUSTOMER = {
  id: 'c0ffee00-1111-4222-8333-444455556666',
  email: 'Ada@Example.com',
} as AuthUser;
const NOW = new Date('2026-12-04T10:00:00.000Z');
const TOKENS = ['hash-a', 'hash-b'];

function setup({
  candidates = [{ id: 11n }, { id: 12n }],
  confirmed = true,
  authEmail = 'ada@example.com',
  authError = null as unknown,
  alreadyMoved = [] as bigint[],
} = {}) {
  const tx = {
    $queryRaw: vi.fn(async () => []),
    supportConversation: {
      updateMany: vi.fn(async ({ where }: { where: { id: bigint } }) => ({
        count: alreadyMoved.includes(where.id) ? 0 : 1,
      })),
      findUnique: vi.fn(async () => ({ status: 'waiting' })),
    },
    supportGuestToken: { deleteMany: vi.fn(async () => ({ count: 1 })) },
    supportConversationEvent: {
      create: vi.fn(async ({ data }: { data: { conversationId: bigint } }) => ({
        id: data.conversationId * 100n,
      })),
    },
  };
  const prisma = {
    supportConversation: { findMany: vi.fn(async () => candidates) },
  };
  const getUserById = vi.fn(async () => ({
    data: {
      user: {
        email: authEmail,
        email_confirmed_at: confirmed ? '2026-12-01T00:00:00Z' : null,
      },
    },
    error: authError,
  }));
  const requests = {
    transaction: vi.fn(async (work: (t: typeof tx) => Promise<unknown>) =>
      work(tx),
    ),
  };
  const bus = { publish: vi.fn() };
  const service = new SupportLinkingService(
    prisma as unknown as PrismaService,
    { auth: { getUserById } } as unknown as SupabaseAdminService,
    requests as unknown as SupportRepository,
    bus as unknown as SupportEventBus,
    { now: () => NOW } as SupportClock,
  );
  return { service, prisma, tx, getUserById, requests, bus };
}

describe('SupportLinkingService.link (SCRUM-60)', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it('does nothing without a token from this browser', async () => {
    const { service, prisma, getUserById } = setup();

    await expect(service.link(CUSTOMER, [])).resolves.toEqual({ linked: 0 });

    expect(prisma.supportConversation.findMany).not.toHaveBeenCalled();
    expect(getUserById).not.toHaveBeenCalled();
  });

  it('looks only for guest requests this browser can open, under the lower-cased account address', async () => {
    const { service, prisma } = setup();

    await service.link(CUSTOMER, TOKENS);

    expect(prisma.supportConversation.findMany).toHaveBeenCalledWith({
      where: {
        AND: [guestScope(TOKENS), { guestEmail: 'ada@example.com' }],
      },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
  });

  it('does not ask Supabase when there is nothing to move', async () => {
    const { service, getUserById, requests } = setup({ candidates: [] });

    await expect(service.link(CUSTOMER, TOKENS)).resolves.toEqual({
      linked: 0,
    });

    expect(getUserById).not.toHaveBeenCalled();
    expect(requests.transaction).not.toHaveBeenCalled();
  });

  it('moves nothing while the account address is not confirmed', async () => {
    const { service, requests, bus } = setup({ confirmed: false });

    await expect(service.link(CUSTOMER, TOKENS)).resolves.toEqual({
      linked: 0,
    });

    expect(requests.transaction).not.toHaveBeenCalled();
    expect(bus.publish).not.toHaveBeenCalled();
  });

  it('moves nothing when the confirmed address in Supabase is a different one', async () => {
    const { service, requests } = setup({ authEmail: 'someone@else.com' });

    await expect(service.link(CUSTOMER, TOKENS)).resolves.toEqual({
      linked: 0,
    });
    expect(requests.transaction).not.toHaveBeenCalled();
  });

  it('moves nothing and logs a warning when Supabase returns an error, so sign-in still works', async () => {
    const { service, requests } = setup({
      authError: new Error('Supabase is down'),
    });

    await expect(service.link(CUSTOMER, TOKENS)).resolves.toEqual({
      linked: 0,
    });
    expect(requests.transaction).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('moves nothing when the Supabase call itself throws', async () => {
    const { service, getUserById, requests } = setup();
    getUserById.mockRejectedValueOnce(new Error('network'));

    await expect(service.link(CUSTOMER, TOKENS)).resolves.toEqual({
      linked: 0,
    });
    expect(requests.transaction).not.toHaveBeenCalled();
  });

  it('locks the customer once, then gives each request to the account and stops its guest tokens', async () => {
    const { service, tx } = setup();

    await expect(service.link(CUSTOMER, TOKENS)).resolves.toEqual({
      linked: 2,
    });

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.supportConversation.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 11n, customerId: null, guestEmail: 'ada@example.com' },
      data: { customerId: CUSTOMER.id, guestToken: null, updatedAt: NOW },
    });
    expect(tx.supportGuestToken.deleteMany).toHaveBeenCalledWith({
      where: { conversationId: 11n },
    });
    expect(tx.supportGuestToken.deleteMany).toHaveBeenCalledWith({
      where: { conversationId: 12n },
    });
  });

  it('writes a history line that keeps the status and says the request was linked', async () => {
    const { service, tx } = setup({ candidates: [{ id: 11n }] });

    await service.link(CUSTOMER, TOKENS);

    expect(tx.supportConversationEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          conversationId: 11n,
          fromStatus: 'waiting',
          toStatus: 'waiting',
          actorType: 'customer',
          actorId: CUSTOMER.id,
          note: LINKED_NOTE,
          createdAt: NOW,
        },
      }),
    );
  });

  it('skips a request another sign-in moved first: no tokens removed, no history line, not counted', async () => {
    const { service, tx, bus } = setup({ alreadyMoved: [11n] });

    await expect(service.link(CUSTOMER, TOKENS)).resolves.toEqual({
      linked: 1,
    });

    expect(tx.supportGuestToken.deleteMany).toHaveBeenCalledTimes(1);
    expect(tx.supportGuestToken.deleteMany).toHaveBeenCalledWith({
      where: { conversationId: 12n },
    });
    expect(tx.supportConversationEvent.create).toHaveBeenCalledTimes(1);
    expect(bus.publish).toHaveBeenCalledTimes(1);
  });

  it('tells the open streams about each moved request once the transaction is done', async () => {
    const { service, requests, tx, bus } = setup();
    requests.transaction.mockImplementationOnce(async (work) => {
      const moved = await work(tx);
      expect(bus.publish).not.toHaveBeenCalled();
      return moved;
    });

    await service.link(CUSTOMER, TOKENS);

    expect(bus.publish.mock.calls).toEqual([
      [{ kind: 'linked', conversationId: 11n, event: { id: 1100n } }],
      [{ kind: 'linked', conversationId: 12n, event: { id: 1200n } }],
    ]);
  });

  it('publishes nothing when the transaction fails to commit', async () => {
    const { service, requests, tx, bus } = setup();
    requests.transaction.mockImplementationOnce(async (work) => {
      await work(tx);
      throw new Error('commit failed');
    });

    await expect(service.link(CUSTOMER, TOKENS)).rejects.toThrow(
      'commit failed',
    );
    expect(bus.publish).not.toHaveBeenCalled();
  });
});
