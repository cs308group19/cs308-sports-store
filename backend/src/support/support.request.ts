import type { AuthUser } from '../auth/auth.types.js';
import { parseId } from '../common/id.js';
import type { SupportCaller } from './support.service.js';
import { readTokenHashes } from './support.token.js';

/** What the support controllers and guards read from a request. */
export function callerOf(
  user: AuthUser | undefined,
  tokens: string | undefined,
  ip: string,
): SupportCaller {
  return { user, tokenHashes: readTokenHashes(tokens), ip };
}

export function conversationIdParam(raw: string): bigint {
  return parseId(raw, 'conversation id');
}
