import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { SupportClock } from './support.clock.js';

/**
 * SCRUM-47. EventSource cannot send headers, so a stream is opened with a signed ticket in the
 * URL instead of a session or guest token. It lives 60 seconds and names one caller and one
 * conversation (an agent's ticket is for their own staff stream).
 *
 * The signing key is made at startup and never leaves the process, like the event bus the streams
 * read from: tickets stop working after a restart, and one API instance issues and checks them.
 */
export const TICKET_LIFETIME_MS = 60_000;

export type TicketClaims =
  | { kind: 'customer'; userId: string; conversationId: string }
  /** `proof` ties the ticket to the guest token without putting its stored hash in a URL. */
  | { kind: 'guest'; proof: string; conversationId: string }
  | { kind: 'agent'; userId: string };

@Injectable()
export class StreamTickets {
  private readonly key = randomBytes(32);

  constructor(@Inject(SupportClock) private readonly clock: SupportClock) {}

  issue(claims: TicketClaims): string {
    const payload = Buffer.from(
      JSON.stringify({
        ...claims,
        expiresAt: this.clock.now().getTime() + TICKET_LIFETIME_MS,
      }),
    ).toString('base64url');
    return `${payload}.${this.sign(payload)}`;
  }

  /** The claims of a ticket this process signed and that has not expired, or null. */
  verify(ticket: unknown): TicketClaims | null {
    if (typeof ticket !== 'string') return null;
    const [payload, signature, ...rest] = ticket.split('.');
    if (!payload || !signature || rest.length > 0) return null;
    if (!equal(signature, this.sign(payload))) return null;
    const { expiresAt, ...claims } = JSON.parse(
      Buffer.from(payload, 'base64url').toString(),
    ) as TicketClaims & { expiresAt: number };
    return this.clock.now().getTime() < expiresAt ? claims : null;
  }

  /** What a guest's ticket carries instead of the token hash. */
  guestProof(tokenHash: string): string {
    return this.sign(`guest:${tokenHash}`);
  }

  matchesGuest(proof: string, storedHash: string | null): boolean {
    return storedHash !== null && equal(proof, this.guestProof(storedHash));
  }

  private sign(text: string): string {
    return createHmac('sha256', this.key).update(text).digest('base64url');
  }
}

function equal(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
