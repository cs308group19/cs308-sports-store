import { refundEmail } from '../mail/customer-emails.js';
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

  it('names the size of a line that has one', () => {
    const line = {
      productName: 'Court shoe',
      quantity: 1,
      unitPricePaidCents: 5000,
      refundCents: 5400,
    };
    const text = approvalText('RET-1', 'RLY-9', [
      { ...line, size: '42' },
      line,
    ]);
    expect(text).toContain('- Court shoe (size 42): 1 × $50.00');
    expect(text).toContain('- Court shoe: 1 × $50.00');
  });

  it('keeps the notification and the refund email on the same amounts', () => {
    const lines = [
      {
        productName: 'Ball',
        quantity: 2,
        unitPricePaid: '20.00',
        refundAmount: '43.20',
      },
      {
        productName: 'Cap',
        quantity: 1,
        unitPricePaid: '15.50',
        refundAmount: '16.74',
      },
    ];
    const notification = approvalText(
      'RET-1',
      'RLY-9',
      lines.map((line) => ({
        productName: line.productName,
        quantity: line.quantity,
        unitPricePaidCents: Math.round(Number(line.unitPricePaid) * 100),
        refundCents: Math.round(Number(line.refundAmount) * 100),
      })),
    );
    const email = refundEmail({
      kind: 'refund',
      returnNumber: 'RET-1',
      orderNumber: 'RLY-9',
      fullName: 'Ada Owner',
      card: { brand: null, last4: null },
      refundedAt: '2026-12-10T09:00:00.000Z',
      items: lines,
    });
    expect(notification).toContain('Refunded amount: $59.94');
    expect(email.blocks[1].rows).toEqual([
      { label: 'Ball × 2', value: '$40.00' },
      { label: 'Cap × 1', value: '$15.50' },
      // $3.20 + $1.24, the two tax shares of the notification.
      { label: 'Tax', value: '$4.44' },
    ]);
    expect(email.blocks[1].total).toEqual({ label: 'Total', value: '$59.94' });
    expect(email.blocks[0].rows[0]).toEqual({
      label: 'The card you paid with',
    });
  });
});
