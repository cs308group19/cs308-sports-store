import {
  approvalText,
  findRejectionNotice,
  rejectionReason,
  rejectionTitle,
} from './return-notices.js';

/** SCRUM-45 and SCRUM-46. The texts of return notifications and emails. */
describe('return notices', () => {
  it('finds a rejection reason by the title written for that return number only', () => {
    const notices = [
      { title: rejectionTitle('RET-1'), body: 'The box was opened.' },
      { title: rejectionTitle('RET-12'), body: 'Other' },
      { title: 'Refund approved for RET-1', body: 'Refunded' },
    ];
    expect(rejectionReason('RET-1', notices)).toBe('The box was opened.');
    expect(rejectionReason('RET-2', notices)).toBeNull();
    expect(findRejectionNotice('RET-12', notices)).toBe(notices[1]);
  });

  it('writes the refund and its split for each line', () => {
    expect(
      approvalText('RET-1', 'RLY-9', [
        {
          productName: 'Ball',
          quantity: 2,
          unitPricePaidCents: 2000,
          refundCents: 4320,
        },
        {
          productName: 'Cap',
          quantity: 1,
          unitPricePaidCents: 1550,
          refundCents: 1674,
        },
      ]),
    ).toBe(
      [
        'Your return RET-1 for order RLY-9 was received and the refund is approved.',
        '- Ball: 2 × $20.00 = $40.00, tax share $3.20, refunded $43.20',
        '- Cap: 1 × $15.50 = $15.50, tax share $1.24, refunded $16.74',
        'Refunded amount: $59.94',
        'The refund goes back to the card you paid with.',
      ].join('\n'),
    );
  });
});
