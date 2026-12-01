import { BadRequestException } from '@nestjs/common';
import {
  generateGuestToken,
  hashGuestToken,
  MAX_SUPPORT_TOKENS,
  matchingHash,
  readTokenHashes,
  sameHash,
  storedHashes,
} from './support.token.js';

describe('guest support tokens', () => {
  it('are 32 random bytes in base64url', () => {
    const token = generateGuestToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(generateGuestToken()).not.toBe(token);
  });

  it('are stored as their SHA-256 hash', () => {
    // sha256("abc"), the published test vector.
    expect(hashGuestToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    const token = generateGuestToken();
    expect(hashGuestToken(token)).not.toContain(token);
  });

  it('compare equal only for the same hash', () => {
    const hash = hashGuestToken('one');
    expect(sameHash(hash, hashGuestToken('one'))).toBe(true);
    expect(sameHash(hash, hashGuestToken('two'))).toBe(false);
    expect(sameHash(hash, hash.slice(1))).toBe(false);
    expect(sameHash(hash, '')).toBe(false);
  });

  it('find the one that opens a request', () => {
    const [a, b, c] = ['a', 'b', 'c'].map(hashGuestToken);
    expect(matchingHash([a, b], [b])).toBe(b);
    expect(matchingHash([a, c], [b, c])).toBe(c);
    expect(matchingHash([a, b], [c])).toBeUndefined();
    expect(matchingHash([], [a])).toBeUndefined();
    expect(matchingHash([a], [])).toBeUndefined();
  });

  it('are every token of a guest request, and none of an account one', () => {
    const guestTokens = [{ tokenHash: 'b' }, { tokenHash: 'c' }];
    expect(
      storedHashes({ customerId: null, guestToken: 'a', guestTokens }),
    ).toEqual(['a', 'b', 'c']);
    expect(
      storedHashes({ customerId: null, guestToken: null, guestTokens: [] }),
    ).toEqual([]);
    expect(
      storedHashes({ customerId: 'jamie', guestToken: 'a', guestTokens }),
    ).toEqual([]);
  });

  it('never accept the stored hash in place of the token', () => {
    const token = generateGuestToken();
    const stored = hashGuestToken(token);
    expect(matchingHash(readTokenHashes(stored), [stored])).toBeUndefined();
    expect(matchingHash(readTokenHashes(token), [stored])).toBe(stored);
  });

  describe('in the X-Support-Token header', () => {
    const [first, second] = [generateGuestToken(), generateGuestToken()];

    it.each([undefined, '', ' , '])('reads no token from %j', (header) => {
      expect(readTokenHashes(header)).toEqual([]);
    });

    it('reads a comma separated list, once each', () => {
      expect(readTokenHashes(`${first}, ${second},${first}`)).toEqual(
        [first, second].map(hashGuestToken),
      );
    });

    it('drops what cannot be a token', () => {
      expect(readTokenHashes(`short,${first}!,${first}x,${second}`)).toEqual([
        hashGuestToken(second),
      ]);
    });

    it('takes 20 tokens and refuses 21', () => {
      const tokens = Array.from(
        { length: MAX_SUPPORT_TOKENS },
        generateGuestToken,
      );
      expect(readTokenHashes(tokens.join(','))).toHaveLength(20);
      expect(() =>
        readTokenHashes([...tokens, generateGuestToken()].join(',')),
      ).toThrow(BadRequestException);
    });
  });
});
