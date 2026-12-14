import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { SupportClock } from './support.clock.js';

export const MESSAGE_LIMIT = 20;
export const MESSAGE_WINDOW_MS = 60_000;
export const GUEST_CREATE_LIMIT = 5;
export const GUEST_CREATE_WINDOW_MS = 60 * 60_000;
export const LINK_LIMIT = 20;
export const LINK_WINDOW_MS = 60_000;
const TOO_MANY_MESSAGES =
  'Too many messages. Please wait a minute and try again.';

/** At most `limit` accepted events per key in any window. Counts in memory only. */
class SlidingWindow {
  private readonly hits = new Map<string, number[]>();
  private lastSweep = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Counts one event, or returns false (and counts nothing) when the key has used its limit. */
  take(key: string, now: number): boolean {
    this.sweep(now);
    const recent = this.recent(key, now);
    const allowed = recent.length < this.limit;
    if (allowed) recent.push(now);
    this.hits.set(key, recent);
    return allowed;
  }

  /** Whether `take` would accept an event now. Counts nothing. */
  hasRoom(key: string, now: number): boolean {
    return this.recent(key, now).length < this.limit;
  }

  private recent(key: string, now: number) {
    return (this.hits.get(key) ?? []).filter(
      (time) => now - time < this.windowMs,
    );
  }

  get size() {
    return this.hits.size;
  }

  /** Forgets keys that have been quiet for a whole window, so the map cannot keep growing. */
  private sweep(now: number) {
    if (now - this.lastSweep < this.windowMs) return;
    this.lastSweep = now;
    for (const [key, times] of this.hits) {
      if (now - (times.at(-1) ?? 0) >= this.windowMs) this.hits.delete(key);
    }
  }
}

/** Who a message counts against: the signed-in user, else the guest token, else the address. */
export function messageLimitKey(sender: {
  userId?: string | null;
  tokenHash?: string | null;
  ip?: string;
}): string {
  if (sender.userId) return `user:${sender.userId}`;
  if (sender.tokenHash) return `token:${sender.tokenHash}`;
  return `ip:${sender.ip}`;
}

/**
 * SCRUM-47. The support limits. The service calls these after it knows the caller owns the
 * request, so a guest cannot get a fresh limit by sending made-up tokens.
 */
@Injectable()
export class SupportRateLimits {
  private readonly messages = new SlidingWindow(
    MESSAGE_LIMIT,
    MESSAGE_WINDOW_MS,
  );
  private readonly guestCreations = new SlidingWindow(
    GUEST_CREATE_LIMIT,
    GUEST_CREATE_WINDOW_MS,
  );

  private readonly linkOpenings = new SlidingWindow(LINK_LIMIT, LINK_WINDOW_MS);

  constructor(@Inject(SupportClock) private readonly clock: SupportClock) {}

  /** 20 emailed links a minute from one address, right or wrong. */
  linkOpening(ip: string | undefined): void {
    if (!this.linkOpenings.take(`ip:${ip}`, this.clock.now().getTime())) {
      throw tooMany('Too many attempts. Please wait a minute and try again.');
    }
  }

  /** 20 messages a minute for each user, guest token or address. */
  message(key: string): void {
    if (!this.messages.take(key, this.clock.now().getTime())) {
      throw tooMany(TOO_MANY_MESSAGES);
    }
  }

  /** Refuses as `message` would, without counting: asked before an upload is read. */
  messageRoom(key: string): void {
    if (!this.messages.hasRoom(key, this.clock.now().getTime())) {
      throw tooMany(TOO_MANY_MESSAGES);
    }
  }

  /** 5 new requests an hour for the guests behind one address. */
  guestCreation(ip: string | undefined): void {
    if (!this.guestCreations.take(`ip:${ip}`, this.clock.now().getTime())) {
      throw tooMany(
        'Too many new support requests from your network. Please try again later.',
      );
    }
  }
}

function tooMany(message: string) {
  return new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      message,
      error: 'Too Many Requests',
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}
