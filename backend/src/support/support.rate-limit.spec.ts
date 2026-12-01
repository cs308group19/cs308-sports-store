import { HttpException } from '@nestjs/common';
import {
  GUEST_CREATE_LIMIT,
  GUEST_CREATE_WINDOW_MS,
  MESSAGE_LIMIT,
  MESSAGE_WINDOW_MS,
  messageLimitKey,
  SupportRateLimits,
} from './support.rate-limit.js';

describe('support rate limits', () => {
  let now: number;
  let limits: SupportRateLimits;

  beforeEach(() => {
    now = Date.parse('2026-12-01T10:00:00Z');
    limits = new SupportRateLimits({ now: () => new Date(now) });
  });

  const times = (count: number, action: () => void) => {
    for (let i = 0; i < count; i++) action();
  };
  const statusOf = (action: () => void) => {
    try {
      action();
    } catch (error) {
      return (error as HttpException).getStatus();
    }
    return 200;
  };

  it('are 20 messages a minute and 5 guest requests an hour', () => {
    expect([MESSAGE_LIMIT, MESSAGE_WINDOW_MS]).toEqual([20, 60_000]);
    expect([GUEST_CREATE_LIMIT, GUEST_CREATE_WINDOW_MS]).toEqual([
      5, 3_600_000,
    ]);
  });

  it('refuse the 21st message in a minute with 429', () => {
    times(20, () => limits.message('user:a'));
    expect(statusOf(() => limits.message('user:a'))).toBe(429);
  });

  it('count each sender separately', () => {
    times(20, () => limits.message('user:a'));
    expect(statusOf(() => limits.message('user:b'))).toBe(200);
    expect(statusOf(() => limits.message('token:a'))).toBe(200);
  });

  it('let a sender continue as old messages leave the window', () => {
    limits.message('user:a');
    now += 30_000;
    times(19, () => limits.message('user:a'));
    now += 29_999;
    expect(statusOf(() => limits.message('user:a'))).toBe(429);
    now += 1;
    expect(statusOf(() => limits.message('user:a'))).toBe(200);
    expect(statusOf(() => limits.message('user:a'))).toBe(429);
  });

  it('do not count refused messages', () => {
    times(20, () => limits.message('user:a'));
    times(5, () => statusOf(() => limits.message('user:a')));
    now += MESSAGE_WINDOW_MS;
    expect(statusOf(() => times(20, () => limits.message('user:a')))).toBe(200);
  });

  it('refuse the 6th guest request from one address within an hour', () => {
    times(5, () => limits.guestCreation('203.0.113.5'));
    expect(statusOf(() => limits.guestCreation('203.0.113.5'))).toBe(429);
    expect(statusOf(() => limits.guestCreation('203.0.113.6'))).toBe(200);
    now += GUEST_CREATE_WINDOW_MS - 1;
    expect(statusOf(() => limits.guestCreation('203.0.113.5'))).toBe(429);
    now += 1;
    expect(statusOf(() => limits.guestCreation('203.0.113.5'))).toBe(200);
  });

  it('refuse the 21st emailed link of a minute from one address', () => {
    times(20, () => limits.linkOpening('203.0.113.5'));
    expect(statusOf(() => limits.linkOpening('203.0.113.5'))).toBe(429);
    expect(statusOf(() => limits.linkOpening('203.0.113.6'))).toBe(200);
    now += 60_000;
    expect(statusOf(() => limits.linkOpening('203.0.113.5'))).toBe(200);
  });

  it('forget senders that have gone quiet', () => {
    times(3, () => limits.message(`user:${Math.random()}`));
    now += MESSAGE_WINDOW_MS;
    limits.message('user:z');
    const window = (limits as unknown as { messages: { size: number } })
      .messages;
    expect(window.size).toBe(1);
  });

  it.each([
    [{ userId: 'u', tokenHash: 't', ip: 'i' }, 'user:u'],
    [{ userId: null, tokenHash: 't', ip: 'i' }, 'token:t'],
    [{ tokenHash: null, ip: 'i' }, 'ip:i'],
  ])('key %j as %s', (sender, key) => {
    expect(messageLimitKey(sender)).toBe(key);
  });
});
