import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Subject } from 'rxjs';
import type { EventRecord, MessageRecord } from './support.mapper.js';

/** Something that happened to a support request, published after it was committed. */
export type SupportChange =
  | {
      kind: 'message';
      conversationId: bigint;
      /** Who had the request when the message was saved. */
      assignedAgentId: string | null;
      requester: string;
      message: MessageRecord;
    }
  | { kind: 'status'; conversationId: bigint; event: EventRecord }
  /** SCRUM-116. The request moved to a customer's account; its guest tokens stopped working. */
  | { kind: 'linked'; conversationId: bigint; event: EventRecord };

/**
 * SCRUM-47. Carries changes to the open streams. It lives in this process, so the streams of one
 * API instance only see what that instance wrote.
 */
@Injectable()
export class SupportEventBus implements OnModuleDestroy {
  private readonly changes = new Subject<SupportChange>();
  private readonly closing = new Subject<void>();
  readonly changes$ = this.changes.asObservable();
  /** Emits when the app shuts down, so the streams end and the server can close. */
  readonly closed$ = this.closing.asObservable();

  publish(change: SupportChange): void {
    this.changes.next(change);
  }

  onModuleDestroy(): void {
    this.closing.next();
    this.closing.complete();
    this.changes.complete();
  }
}
