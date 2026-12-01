import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SupabaseAdminService } from '../supabase/supabase-admin.service.js';
import { SupportEventBus } from './support.bus.js';
import { SupportClock } from './support.clock.js';
import { describeFailure } from './support.error.filter.js';
import { eventSelect, type EventRecord } from './support.mapper.js';
import {
  guestScope,
  lockCustomer,
  SupportRepository,
} from './support.repository.js';

export const LINKED_NOTE = 'Linked to your account';

/**
 * SCRUM-116. Moves a visitor's support requests to the account they sign in to, as the guest
 * cart is moved.
 *
 * A request moves when its email address is the account's confirmed address AND this browser
 * sends a token that opens it (it created the request, or opened its emailed link). The address
 * alone is not enough: registration marks every address as confirmed without anyone proving it
 * is theirs, so that rule would let someone sign up with another person's address and read
 * their conversations.
 */
@Injectable()
export class SupportLinkingService {
  private readonly logger = new Logger('Support');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SupabaseAdminService)
    private readonly supabase: SupabaseAdminService,
    @Inject(SupportRepository) private readonly requests: SupportRepository,
    @Inject(SupportEventBus) private readonly bus: SupportEventBus,
    @Inject(SupportClock) private readonly clock: SupportClock,
  ) {}

  async link(
    customer: AuthUser,
    tokenHashes: string[],
  ): Promise<{ linked: number }> {
    if (tokenHashes.length === 0) return { linked: 0 };
    const email = customer.email.toLowerCase();
    const candidates = await this.prisma.supportConversation.findMany({
      where: { AND: [guestScope(tokenHashes), { guestEmail: email }] },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    // Nothing to move costs one query: Supabase is asked only when there is.
    if (candidates.length === 0) return { linked: 0 };
    if (!(await this.hasConfirmedEmail(customer.id, email))) {
      return { linked: 0 };
    }

    const moved = await this.requests.transaction(async (tx) => {
      // As in creating and reopening: a customer's requests change one at a time.
      await lockCustomer(tx, customer.id);
      const done: { id: bigint; event: EventRecord }[] = [];
      for (const { id } of candidates) {
        const at = this.clock.now();
        const { count } = await tx.supportConversation.updateMany({
          where: { id, customerId: null, guestEmail: email },
          data: { customerId: customer.id, guestToken: null, updatedAt: at },
        });
        // Another sign-in moved it first.
        if (count === 0) continue;
        await tx.supportGuestToken.deleteMany({
          where: { conversationId: id },
        });
        const row = await tx.supportConversation.findUnique({
          where: { id },
          select: { status: true },
        });
        const { status } = row!;
        // A line in the history that changes no status.
        const event = await tx.supportConversationEvent.create({
          data: {
            conversationId: id,
            fromStatus: status,
            toStatus: status,
            actorType: 'customer',
            actorId: customer.id,
            note: LINKED_NOTE,
            createdAt: at,
          },
          select: eventSelect,
        });
        done.push({ id, event });
      }
      return done;
    });
    for (const { id, event } of moved) {
      this.bus.publish({ kind: 'linked', conversationId: id, event });
    }
    return { linked: moved.length };
  }

  /** Whether Supabase Auth has this address, confirmed, for this account. */
  private async hasConfirmedEmail(userId: string, email: string) {
    try {
      const { data, error } = await this.supabase.auth.getUserById(userId);
      if (error) throw error;
      const user = data.user;
      return Boolean(
        user?.email_confirmed_at && user.email?.toLowerCase() === email,
      );
    } catch (error) {
      // Not linked now; the next sign-in tries again.
      this.logger.warn(
        `Could not check an account's email address: ${describeFailure(error)}`,
      );
      return false;
    }
  }
}
