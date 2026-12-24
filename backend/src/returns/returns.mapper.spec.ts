import { toCustomerReturn, type ReturnRecord } from './returns.mapper.js';

/** SCRUM-45 and SCRUM-46. The customer sees when the decision was emailed, like the staff page. */
describe('toCustomerReturn emailSentAt', () => {
  const sentAt = new Date('2026-12-10T09:00:05.000Z');
  const record = (overrides: Partial<ReturnRecord> = {}): ReturnRecord => ({
    id: 9n,
    returnNumber: 'RET-9',
    orderId: 31n,
    status: 'requested',
    reason: 'Too small',
    requestedAt: new Date('2026-12-05T07:00:00.000Z'),
    order: {
      orderNumber: 'RLY-31',
      createdAt: new Date('2026-12-01T07:00:00.000Z'),
      status: 'delivered',
    },
    items: [],
    refund: null,
    ...overrides,
  });
  const refund = (notifiedAt: Date | null) => ({
    refundedAt: new Date('2026-12-10T09:00:00.000Z'),
    notifiedAt,
  });

  it('is the refund email time of an approved refund', () => {
    const shown = toCustomerReturn(
      record({ status: 'refunded', refund: refund(sentAt) }),
      null,
    );
    expect(shown.emailSentAt).toBe('2026-12-10T09:00:05.000Z');
    expect(
      toCustomerReturn(
        record({ status: 'refunded', refund: refund(null) }),
        null,
      ).emailSentAt,
    ).toBeNull();
  });

  it('is the rejection notification email time of a rejected request', () => {
    const shown = toCustomerReturn(record({ status: 'rejected' }), {
      body: 'The ball was used.',
      emailedAt: sentAt,
    });
    expect(shown).toMatchObject({
      rejectionReason: 'The ball was used.',
      emailSentAt: '2026-12-10T09:00:05.000Z',
    });
    expect(
      toCustomerReturn(record({ status: 'rejected' }), {
        body: 'The ball was used.',
        emailedAt: null,
      }).emailSentAt,
    ).toBeNull();
  });

  it('is null before a decision, whatever the notices say', () => {
    expect(
      toCustomerReturn(record({ status: 'received' }), {
        body: 'x',
        emailedAt: sentAt,
      }).emailSentAt,
    ).toBeNull();
  });
});
