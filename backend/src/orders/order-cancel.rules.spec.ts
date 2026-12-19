import { checkCancel } from './order-cancel.rules.js';

/** SCRUM-44. Cancel only while the order and every one of its deliveries are processing. */
describe('checkCancel', () => {
  it('allows an order whose deliveries are all processing', () => {
    expect(checkCancel('processing', ['processing', 'processing'])).toEqual({
      allowed: true,
    });
  });

  it('refuses when one delivery is already in transit, even if the order still says processing', () => {
    expect(
      checkCancel('processing', ['processing', 'in_transit']),
    ).toMatchObject({
      allowed: false,
      reason: expect.stringContaining('already shipped'),
    });
  });

  it.each(['in_transit', 'delivered'] as const)(
    'refuses an order that is %s',
    (status) => {
      expect(checkCancel(status, [status]).allowed).toBe(false);
    },
  );

  it('refuses an order that is already cancelled, with its own message', () => {
    expect(checkCancel('cancelled', ['cancelled'])).toEqual({
      allowed: false,
      reason: 'This order is already cancelled.',
    });
  });
});
