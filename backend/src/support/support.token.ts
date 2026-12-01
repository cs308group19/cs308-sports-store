import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';

/**
 * SCRUM-47. A guest proves a support request is theirs with a random token. Only its SHA-256 hash
 * is stored (in `support_conversations.guest_token`), so the database never holds a usable one.
 */
export const SUPPORT_TOKEN_HEADER = 'x-support-token';
/** As many requests as one browser keeps. */
export const MAX_SUPPORT_TOKENS = 20;

/** 32 random bytes in base64url. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function generateGuestToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashGuestToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Compares two hashes in constant time. */
export function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** The hash among `hashes` that opens a request storing `stored`, if there is one. */
export function matchingHash(
  hashes: readonly string[],
  stored: string | null,
): string | undefined {
  if (stored === null) return undefined;
  let match: string | undefined;
  // No early return: the time taken does not depend on which token matched.
  for (const hash of hashes) {
    if (sameHash(hash, stored)) match = hash;
  }
  return match;
}

/**
 * The hashes of the tokens in an X-Support-Token header (comma separated). Something that cannot
 * be a token is dropped, so it matches nothing; more than 20 entries is a 400.
 */
export function readTokenHashes(header: string | undefined): string[] {
  const entries = (header ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  if (entries.length > MAX_SUPPORT_TOKENS) {
    throw new BadRequestException(
      `Send at most ${MAX_SUPPORT_TOKENS} support tokens.`,
    );
  }
  return [
    ...new Set(
      entries.filter((entry) => TOKEN_PATTERN.test(entry)).map(hashGuestToken),
    ),
  ];
}
