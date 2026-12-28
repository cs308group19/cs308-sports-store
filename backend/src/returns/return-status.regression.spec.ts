import { describe, expect, it } from 'vitest';
import { checkStaffAction, unitsLeftToReturn } from './return-rules.js';

/**
 * SCRUM-59. Every move a sales manager can try on a return request, and which ones are refused
 * (SCRUM-45 and SCRUM-46).
 */

describe('return request statuses', () => {
  const statuses = [
    'requested',
    'received',
    'approved',
    'refunded',
    'rejected',
  ] as const;
  const actions = ['receive', 'approve', 'reject'] as const;
  /** The only moves the sales manager may make (requirement 16). */
  const allowed = new Set([
    'requested:receive',
    'requested:reject',
    'received:approve',
    'received:reject',
  ]);

  it.each(
    statuses.flatMap((status) =>
      actions.map((action) => [status, action] as const),
    ),
  )('%s + %s', (status, action) => {
    const check = checkStaffAction(status, action);
    expect(check.allowed).toBe(allowed.has(`${status}:${action}`));
    if (!check.allowed) expect(check.reason.length).toBeGreaterThan(0);
  });

  it('frees the units of a rejected request, but not of a pending or refunded one', () => {
    expect(
      unitsLeftToReturn(3, [
        { status: 'rejected', quantity: 2 },
        { status: 'requested', quantity: 1 },
      ]),
    ).toBe(2);
    expect(
      unitsLeftToReturn(3, [
        { status: 'refunded', quantity: 2 },
        { status: 'received', quantity: 1 },
      ]),
    ).toBe(0);
    expect(unitsLeftToReturn(1, [{ status: 'refunded', quantity: 5 }])).toBe(0);
  });
});
