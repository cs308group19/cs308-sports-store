/**
 * SCRUM-47. A guest's proof that a support request is theirs. The backend gives each new guest
 * request a token once; this browser keeps the newest ones and sends them in X-Support-Token.
 */
export const SUPPORT_TOKENS_KEY = "rally.support.tokens";
/** The backend refuses a header with more. */
export const MAX_SUPPORT_TOKENS = 20;

/** 32 random bytes in base64url. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

type TokenStorage = Pick<Storage, "getItem" | "setItem">;

/** The saved tokens, newest first. Anything damaged is dropped. */
export function parseTokens(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const saved: unknown = JSON.parse(raw);
    if (!Array.isArray(saved)) return [];
    return newestTokens(saved.filter((entry): entry is string => typeof entry === "string"));
  } catch {
    return [];
  }
}

/** Real tokens only, each once, at most 20 of them from the front. */
export function newestTokens(tokens: readonly string[]): string[] {
  return [...new Set(tokens.filter((token) => TOKEN_PATTERN.test(token)))].slice(
    0,
    MAX_SUPPORT_TOKENS,
  );
}

/** `storage` is a function because reading window.localStorage itself can throw. */
export function createTokenStore(storage: () => TokenStorage) {
  /** Tokens that could not be saved. They last until the page is closed. */
  let unsaved: string[] = [];

  const saved = (): string[] => {
    try {
      return parseTokens(storage().getItem(SUPPORT_TOKENS_KEY));
    } catch {
      return [];
    }
  };

  /** Read every time, so a request started in another tab is seen too. */
  const all = (): string[] => newestTokens([...unsaved, ...saved()]);

  return {
    all,
    add(token: string): void {
      const next = newestTokens([token, ...all()]);
      try {
        storage().setItem(SUPPORT_TOKENS_KEY, JSON.stringify(next));
        unsaved = [];
      } catch {
        unsaved = next;
      }
    },
  };
}

export const supportTokens = createTokenStore(() => window.localStorage);
