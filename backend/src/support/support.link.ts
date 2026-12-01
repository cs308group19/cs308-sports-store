import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

/**
 * SCRUM-116. The private link in a guest's emails: `/support/requests/:id?t=SIGNED`. Only the
 * hash of a guest token is stored, so the link cannot carry one. Instead it carries a signature
 * of the request's id made with SUPPORT_LINK_SECRET, which the server computes again to check.
 *
 * The same request always gets the same link, and it cannot be turned into a link to another
 * one. It stops working 30 days after the request is closed, or when the request moves to an
 * account.
 */
export const LINK_PURPOSE = 'guest-link';
export const LINK_VALID_AFTER_CLOSE_MS = 30 * 24 * 60 * 60 * 1000;

/** Closed more than 30 days before `now`. */
export function isLinkExpired(closedAt: Date | null, now: Date): boolean {
  return (
    closedAt !== null &&
    now.getTime() - closedAt.getTime() > LINK_VALID_AFTER_CLOSE_MS
  );
}

@Injectable()
export class GuestLinks {
  private readonly secret: string;
  private readonly appUrl: string;

  constructor(@Inject(ConfigService) config: ConfigService<Env, true>) {
    this.secret = config.get('SUPPORT_LINK_SECRET', { infer: true });
    this.appUrl = config.get('APP_URL', { infer: true });
  }

  sign(conversationId: bigint): string {
    return createHmac('sha256', this.secret)
      .update(`${LINK_PURPOSE}:${conversationId}`)
      .digest('base64url');
  }

  /** Compares in constant time. */
  verify(conversationId: bigint, signature: string): boolean {
    const expected = Buffer.from(this.sign(conversationId));
    const given = Buffer.from(signature);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  /** Built from APP_URL, never from anything a request says about the host. */
  url(conversationId: bigint): string {
    return `${this.appUrl}/support/requests/${conversationId}?t=${this.sign(conversationId)}`;
  }
}
