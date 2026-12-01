import type { SupportClock } from './support.clock.js';
import { StreamTickets, TICKET_LIFETIME_MS } from './support.ticket.js';
import { hashGuestToken } from './support.token.js';

describe('stream tickets', () => {
  let now = new Date('2026-12-01T10:00:00Z');
  const clock: SupportClock = { now: () => now };
  const later = (ms: number) => {
    now = new Date(now.getTime() + ms);
  };
  const tickets = new StreamTickets(clock);
  const claims = {
    kind: 'customer',
    userId: 'customer-1',
    conversationId: '7',
  } as const;

  it('give back the caller and conversation they were issued for', () => {
    expect(tickets.verify(tickets.issue(claims))).toEqual(claims);
    const agent = { kind: 'agent', userId: 'agent-1' } as const;
    expect(tickets.verify(tickets.issue(agent))).toEqual(agent);
  });

  it('live 60 seconds', () => {
    expect(TICKET_LIFETIME_MS).toBe(60_000);
    const ticket = tickets.issue(claims);
    later(TICKET_LIFETIME_MS - 1);
    expect(tickets.verify(ticket)).toEqual(claims);
    later(1);
    expect(tickets.verify(ticket)).toBeNull();
  });

  it('cannot be changed', () => {
    const [payload, signature] = tickets.issue(claims).split('.');
    const other = Buffer.from(
      JSON.stringify({
        ...claims,
        conversationId: '8',
        expiresAt: now.getTime() + 60_000,
      }),
    ).toString('base64url');
    expect(tickets.verify(`${other}.${signature}`)).toBeNull();
    expect(tickets.verify(`${payload}.${signature.slice(1)}`)).toBeNull();
  });

  it('are only accepted by the process that signed them', () => {
    expect(new StreamTickets(clock).verify(tickets.issue(claims))).toBeNull();
  });

  it.each([undefined, null, 42, '', 'abc', 'a.b', 'a.b.c', ['a.b']])(
    'refuse %j',
    (value) => {
      expect(tickets.verify(value)).toBeNull();
    },
  );

  it('tie a guest ticket to the token without carrying its hash', () => {
    const hash = hashGuestToken('guest');
    const proof = tickets.guestProof(hash);
    const ticket = tickets.issue({
      kind: 'guest',
      proof,
      conversationId: '7',
    });
    const payload = Buffer.from(ticket.split('.')[0], 'base64url').toString();
    expect(payload).not.toContain(hash);
    expect(tickets.matchesGuest(proof, hash)).toBe(true);
    expect(tickets.matchesGuest(proof, hashGuestToken('other'))).toBe(false);
    expect(tickets.matchesGuest(proof, null)).toBe(false);
  });
});
