import {
  autoCloseTime,
  checkTransition,
  ConversationStatus,
  isExpired,
  REOPEN_WINDOW_MS,
  reopenCutoff,
  type SupportAction,
  type SupportActor,
} from './support.rules.js';

const NOW = new Date('2026-12-10T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const DAY = 24 * 60 * 60 * 1000;

const STATUSES = Object.values(ConversationStatus);
const ACTORS: SupportActor[] = ['customer', 'guest', 'agent', 'system'];
const ACTIONS: SupportAction[] = [
  'claim',
  'release',
  'resolve',
  'reopen',
  'close',
  'auto_close',
];

/** Every change the plan allows: action, from, to and who. Everything else must be refused. */
const ALLOWED: [
  SupportAction,
  ConversationStatus,
  ConversationStatus,
  SupportActor[],
][] = [
  ['claim', 'waiting', 'active', ['agent']],
  ['release', 'active', 'waiting', ['agent']],
  ['resolve', 'active', 'resolved', ['agent']],
  ['reopen', 'resolved', 'waiting', ['customer', 'guest']],
  ['close', 'waiting', 'closed', ['customer', 'guest']],
  ['close', 'active', 'closed', ['customer', 'guest']],
  ['close', 'resolved', 'closed', ['customer', 'guest']],
  ['auto_close', 'resolved', 'closed', ['system']],
];

/** A resolved time for which the action is in its window. */
const resolvedAtFor = (action: SupportAction) =>
  action === 'auto_close' ? ago(8 * DAY) : ago(DAY);

describe('support status rules', () => {
  const combinations = ACTIONS.flatMap((action) =>
    STATUSES.flatMap((from) =>
      ACTORS.map((actor) => ({ action, from, actor })),
    ),
  );

  it.each(combinations)(
    '$actor: $action from $from',
    ({ action, from, actor }) => {
      const row = ALLOWED.find(
        ([a, f, , who]) => a === action && f === from && who.includes(actor),
      );
      const result = checkTransition({
        action,
        from,
        actor,
        isAssignedAgent: true,
        resolvedAt: resolvedAtFor(action),
        now: NOW,
      });
      if (row) {
        expect(result).toEqual({ allowed: true, to: row[2] });
      } else {
        expect(result.allowed).toBe(false);
      }
    },
  );

  it('keeps a closed request read-only for everyone', () => {
    for (const action of ACTIONS) {
      for (const actor of ACTORS) {
        expect(
          checkTransition({
            action,
            from: 'closed',
            actor,
            isAssignedAgent: true,
            resolvedAt: ago(DAY),
            now: NOW,
          }).allowed,
        ).toBe(false);
      }
    }
  });

  it.each(['release', 'resolve'] as const)(
    'lets only the agent who has the request %s it',
    (action) => {
      for (const isAssignedAgent of [false, undefined]) {
        expect(
          checkTransition({
            action,
            from: 'active',
            actor: 'agent',
            isAssignedAgent,
            now: NOW,
          }),
        ).toEqual({ allowed: false, refusal: 'not_assigned' });
      }
    },
  );

  it('names why a change is refused', () => {
    expect(
      checkTransition({
        action: 'claim',
        from: 'active',
        actor: 'agent',
        now: NOW,
      }),
    ).toEqual({ allowed: false, refusal: 'wrong_status' });
    expect(
      checkTransition({
        action: 'claim',
        from: 'waiting',
        actor: 'customer',
        now: NOW,
      }),
    ).toEqual({ allowed: false, refusal: 'not_allowed' });
  });

  describe('the seven days after a request is solved', () => {
    const reopen = (resolvedAt: Date | null) =>
      checkTransition({
        action: 'reopen',
        from: 'resolved',
        actor: 'customer',
        resolvedAt,
        now: NOW,
      });
    const autoClose = (resolvedAt: Date | null) =>
      checkTransition({
        action: 'auto_close',
        from: 'resolved',
        actor: 'system',
        resolvedAt,
        now: NOW,
      });

    it.each([
      ['just solved', 0],
      ['a day later', DAY],
      ['one millisecond before the end', REOPEN_WINDOW_MS - 1],
    ])('can be reopened and not auto-closed: %s', (_name, age) => {
      expect(reopen(ago(age))).toEqual({ allowed: true, to: 'waiting' });
      expect(autoClose(ago(age))).toEqual({
        allowed: false,
        refusal: 'not_expired',
      });
      expect(isExpired('resolved', ago(age), NOW)).toBe(false);
    });

    it.each([
      ['exactly seven days', REOPEN_WINDOW_MS],
      ['one millisecond later', REOPEN_WINDOW_MS + 1],
      ['a month later', 30 * DAY],
    ])('is closed instead of reopened: %s', (_name, age) => {
      expect(reopen(ago(age))).toEqual({
        allowed: false,
        refusal: 'reopen_expired',
      });
      expect(autoClose(ago(age))).toEqual({ allowed: true, to: 'closed' });
      expect(isExpired('resolved', ago(age), NOW)).toBe(true);
    });

    it('neither reopens nor auto-closes a row without a solving time', () => {
      expect(reopen(null).allowed).toBe(false);
      expect(autoClose(null).allowed).toBe(false);
    });

    it.each(['waiting', 'active', 'closed'] as const)(
      'never expires a %s request',
      (status) => {
        expect(isExpired(status, ago(30 * DAY), NOW)).toBe(false);
      },
    );

    it('is exactly seven days long', () => {
      expect(REOPEN_WINDOW_MS).toBe(7 * DAY);
      expect(reopenCutoff(NOW)).toEqual(new Date('2026-12-03T12:00:00.000Z'));
      expect(autoCloseTime(new Date('2026-12-03T12:00:00.000Z'))).toEqual(NOW);
    });
  });
});
