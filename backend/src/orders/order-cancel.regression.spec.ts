import { describe, expect, it } from 'vitest';
import { OrderStatus } from '../generated/prisma/enums.js';
import { checkCancel } from './order-cancel.rules.js';

/**
 * SCRUM-59. An order can be cancelled only while every part of it is processing (SCRUM-44).
 */

describe('cancel only while processing', () => {
  const { processing, in_transit, delivered, cancelled } = OrderStatus;

  it.each([
    [
      'one item still processing, one shipped',
      processing,
      [processing, in_transit],
    ],
    ['everything delivered', delivered, [delivered, delivered]],
    ['in transit', in_transit, [in_transit]],
  ] as const)('refuses an order with %s', (_case, order, deliveries) => {
    expect(checkCancel(order, deliveries)).toMatchObject({ allowed: false });
  });

  it('refuses to cancel twice, with its own message', () => {
    expect(checkCancel(cancelled, [cancelled])).toEqual({
      allowed: false,
      reason: 'This order is already cancelled.',
    });
  });

  it('allows a multi-item order whose every delivery is still processing', () => {
    expect(
      checkCancel(processing, [processing, processing, processing]),
    ).toEqual({
      allowed: true,
    });
  });
});
