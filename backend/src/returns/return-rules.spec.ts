import { checkStaffAction, unitsLeftToReturn } from './return-rules.js';

describe('unitsLeftToReturn (SCRUM-45)', () => {
  it('takes away units in requests that were not rejected', () => {
    expect(unitsLeftToReturn(3, [])).toBe(3);
    expect(
      unitsLeftToReturn(3, [
        { status: 'requested', quantity: 1 },
        { status: 'refunded', quantity: 1 },
      ]),
    ).toBe(1);
    expect(unitsLeftToReturn(3, [{ status: 'rejected', quantity: 2 }])).toBe(3);
  });
});

/** SCRUM-46. requested → received → refunded, or → rejected; nothing else. */
describe('checkStaffAction', () => {
  it.each([
    ['requested', 'receive'],
    ['received', 'approve'],
    ['requested', 'reject'],
    ['received', 'reject'],
  ] as const)('allows %s → %s', (status, action) => {
    expect(checkStaffAction(status, action)).toEqual({ allowed: true });
  });

  it.each([
    ['requested', 'approve', 'Mark the return as received before approving'],
    ['received', 'receive', 'already marked as received'],
    ['refunded', 'approve', 'This refund was already approved.'],
    ['refunded', 'reject', 'already refunded'],
    ['refunded', 'receive', 'already refunded'],
    ['rejected', 'approve', 'was rejected'],
    ['rejected', 'receive', 'was rejected'],
    ['rejected', 'reject', 'was rejected'],
    ['approved', 'reject', 'can no longer change'],
  ] as const)('refuses %s → %s', (status, action, reason) => {
    const check = checkStaffAction(status, action);
    expect(check.allowed).toBe(false);
    expect(check.allowed ? '' : check.reason).toContain(reason);
  });
});
