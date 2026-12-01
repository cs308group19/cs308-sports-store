import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  type MessageEvent,
  UnauthorizedException,
} from '@nestjs/common';
import {
  catchError,
  concatMap,
  EMPTY,
  from,
  interval,
  map,
  merge,
  type Observable,
  of,
  takeUntil,
  takeWhile,
} from 'rxjs';
import { UserRole } from '../auth/roles.js';
import { catalogueId } from '../common/id.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { type SupportChange, SupportEventBus } from './support.bus.js';
import { describeFailure } from './support.error.filter.js';
import { toEventView, toMessageView } from './support.mapper.js';
import { requestNotFound, SupportRepository } from './support.repository.js';
import { SupportService } from './support.service.js';
import { StreamTickets, type TicketClaims } from './support.ticket.js';
import { storedHashes } from './support.token.js';

/** How often an open stream gets a comment line, so proxies do not drop a quiet connection. */
export const SUPPORT_HEARTBEAT_MS = Symbol('SUPPORT_HEARTBEAT_MS');
export const DEFAULT_HEARTBEAT_MS = 25_000;

const HEARTBEAT: MessageEvent = { comment: 'heartbeat' };
/** Sent once, first, in line with the changes that follow it. */
const CONNECTED = { kind: 'connected' } as const;

type StreamInput = SupportChange | typeof CONNECTED;

/** Why the queue or an agent's list changed, from the event's two statuses. */
export function changeReason(
  fromStatus: string | null,
  toStatus: string,
): 'created' | 'claimed' | 'released' | 'reopened' | 'resolved' | 'closed' {
  if (toStatus === 'closed') return 'closed';
  if (toStatus === 'resolved') return 'resolved';
  if (toStatus === 'active') return 'claimed';
  if (fromStatus === null) return 'created';
  return fromStatus === 'active' ? 'released' : 'reopened';
}

function invalidTicket() {
  return new UnauthorizedException('Invalid or expired stream ticket.');
}

/** SCRUM-47 and SCRUM-49. The Server-Sent Events streams, fed by the event bus. */
@Injectable()
export class SupportStreamService {
  private readonly logger = new Logger('Support');

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SupportRepository) private readonly requests: SupportRepository,
    @Inject(SupportService) private readonly support: SupportService,
    @Inject(SupportEventBus) private readonly bus: SupportEventBus,
    @Inject(StreamTickets) private readonly tickets: StreamTickets,
    @Inject(SUPPORT_HEARTBEAT_MS) private readonly heartbeatMs: number,
  ) {}

  /**
   * One request, for its owner: `message`, `status` and, while it waits, `queue` events. It starts
   * with a `status` event for where the request stands now. Everything is checked here, before the
   * stream opens, so a refusal is an ordinary JSON error.
   */
  async conversationStream(
    id: bigint,
    ticket: unknown,
  ): Promise<Observable<MessageEvent>> {
    const claims = this.tickets.verify(ticket);
    if (
      !claims ||
      claims.kind === 'agent' ||
      claims.conversationId !== id.toString()
    ) {
      throw invalidTicket();
    }
    if (!(await this.owns(claims, id))) throw requestNotFound();

    const changes = merge(this.bus.changes$, of(CONNECTED)).pipe(
      concatMap((input) => {
        // The guest tokens stopped working, so a guest's stream ends here (null).
        const movedAway =
          claims.kind === 'guest' &&
          input.kind === 'linked' &&
          input.conversationId === id;
        return movedAway
          ? of(null)
          : this.safely(() => this.conversationEvents(id, input));
      }),
    );
    return merge(
      changes,
      interval(this.heartbeatMs).pipe(map(() => HEARTBEAT)),
    ).pipe(
      takeWhile((event): event is MessageEvent => event !== null),
      takeUntil(this.bus.closed$),
    );
  }

  /**
   * The agent's stream: a `queue` event whenever any request changes status, and `message` events
   * for the requests assigned to this agent. The role is read again on every heartbeat, and the
   * stream ends when it is gone.
   */
  async agentStream(ticket: unknown): Promise<Observable<MessageEvent>> {
    const claims = this.tickets.verify(ticket);
    if (claims?.kind !== 'agent') throw invalidTicket();
    const agentId = claims.userId;
    if (!(await this.isAgent(agentId))) {
      throw new ForbiddenException(
        'Your role is not allowed to use this resource',
      );
    }

    const changes = merge(this.bus.changes$, of(CONNECTED)).pipe(
      map((input) => this.agentEvent(agentId, input)),
      concatMap((event) => (event ? of(event) : EMPTY)),
    );
    // Null ends the stream.
    const heartbeats = interval(this.heartbeatMs).pipe(
      concatMap(() =>
        from(
          this.isAgent(agentId).then(
            (allowed) => (allowed ? HEARTBEAT : null),
            // The database could not answer: try again at the next beat.
            () => HEARTBEAT,
          ),
        ),
      ),
    );
    return merge(changes, heartbeats).pipe(
      takeWhile((event): event is MessageEvent => event !== null),
      takeUntil(this.bus.closed$),
    );
  }

  /** Whether the ticket still opens this request: it may have changed owner since. */
  private async owns(
    claims: Exclude<TicketClaims, { kind: 'agent' }>,
    id: bigint,
  ) {
    const record = await this.requests.find(id);
    if (!record) return false;
    return claims.kind === 'customer'
      ? record.customerId === claims.userId
      : storedHashes(record).some((hash) =>
          this.tickets.matchesGuest(claims.proof, hash),
        );
  }

  private async conversationEvents(
    id: bigint,
    input: StreamInput,
  ): Promise<MessageEvent[]> {
    const conversationId = catalogueId(id);
    if (input.kind === 'message') {
      if (input.conversationId !== id) return [];
      const message = toMessageView(input.message, 'customer', input.requester);
      return [{ type: 'message', data: { conversationId, message } }];
    }

    const own = input.kind === 'connected' || input.conversationId === id;
    // Another request matters only if it joined or left the queue this one is in.
    const movesQueue =
      input.kind === 'status' &&
      (input.event.fromStatus === 'waiting' ||
        input.event.toStatus === 'waiting');
    if (!own && !movesQueue) return [];

    const record = await this.requests.find(id);
    if (!record) return [];
    if (!own && record.status !== 'waiting') return [];
    const queuePosition = await this.requests.queuePosition(record);
    const opening = this.support.openingState();
    if (!own) {
      return [
        {
          type: 'queue',
          data: { conversationId, queuePosition, ...opening },
        },
      ];
    }
    const events = await this.requests.events(id);
    return [
      {
        type: 'status',
        data: {
          conversationId,
          status: record.status,
          resolvedAt: record.resolvedAt?.toISOString() ?? null,
          closedAt: record.closedAt?.toISOString() ?? null,
          ...this.support.standing(record, events, queuePosition),
          ...opening,
          // The change that caused this event; null on the first one.
          event:
            input.kind === 'status'
              ? toEventView(input.event, 'customer', '')
              : null,
        },
      },
    ];
  }

  private agentEvent(agentId: string, input: StreamInput): MessageEvent | null {
    if (input.kind === 'connected') {
      // Tells the page the stream is open: load the queue now and nothing is missed.
      return { type: 'queue', data: { reason: 'connected' } };
    }
    if (input.kind === 'linked') {
      return {
        type: 'queue',
        data: {
          reason: 'updated',
          conversationId: catalogueId(input.conversationId),
          status: input.event.toStatus,
        },
      };
    }
    if (input.kind === 'status') {
      const { fromStatus, toStatus } = input.event;
      return {
        type: 'queue',
        data: {
          reason: changeReason(fromStatus, toStatus),
          conversationId: catalogueId(input.conversationId),
          status: toStatus,
        },
      };
    }
    if (input.assignedAgentId !== agentId) return null;
    return {
      type: 'message',
      data: {
        conversationId: catalogueId(input.conversationId),
        message: toMessageView(input.message, 'agent', input.requester),
      },
    };
  }

  private async isAgent(userId: string) {
    const profile = await this.prisma.profile.findUnique({
      where: { id: userId },
    });
    return profile?.role === UserRole.support_agent;
  }

  /** One change that cannot be sent is skipped: it must not end the stream. */
  private safely(
    events: () => Promise<MessageEvent[]>,
  ): Observable<MessageEvent> {
    return from(events()).pipe(
      concatMap((list) => from(list)),
      catchError((error: unknown) => {
        this.logger.error(
          `A support stream event failed: ${describeFailure(error)}`,
        );
        return EMPTY;
      }),
    );
  }
}
