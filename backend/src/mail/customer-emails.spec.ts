import {
  type CancelEmailData,
  cancelEmail,
  cardLine,
  customerEmail,
  greeting,
  type RefundEmailData,
  refundEmail,
  rejectionEmail,
} from './customer-emails.js';
import { renderEmailHtml, renderEmailText } from './email-layout.js';

/** SCRUM-44 and SCRUM-46. The cancel, refund and rejection emails, built from plain data. */
describe('customer emails', () => {
  const cancel: CancelEmailData = {
    kind: 'cancel',
    orderNumber: 'RLY-7F3A',
    fullName: 'Jamie Lee Doe',
    refunded: true,
    paymentTaken: true,
    card: { brand: 'Visa', last4: '4242' },
    cancelledAt: '2026-12-19T10:00:00.000Z',
    items: [
      {
        productName: 'Nike Men Air Force 1 White Shoes',
        quantity: 1,
        lineTotal: '110.00',
      },
    ],
    subtotal: '110.00',
    deliveryFee: null,
    taxAmount: '8.80',
    totalAmount: '118.80',
  };
  const refund: RefundEmailData = {
    kind: 'refund',
    returnNumber: 'RET-BA3C',
    orderNumber: 'RLY-7F3A',
    fullName: 'Jamie Doe',
    card: { brand: 'Visa', last4: '4242' },
    refundedAt: '2026-12-19T10:00:00.000Z',
    items: [
      {
        productName: 'Nike Men White Egoli FG Sports Shoes',
        quantity: 1,
        unitPricePaid: '55.00',
        refundAmount: '59.40',
      },
    ],
  };

  it('greets by first name, or without a name', () => {
    expect(greeting('Jamie Lee Doe')).toBe('Hello Jamie,');
    expect(greeting('  ')).toBe('Hello,');
  });

  it('writes the card, or "The card you paid with" when a part is missing', () => {
    expect(cardLine({ brand: 'Visa', last4: '4242' })).toBe(
      'Visa **** **** **** 4242',
    );
    expect(cardLine({ brand: null, last4: '4242' })).toBe(
      'The card you paid with',
    );
    expect(cardLine({ brand: 'Visa', last4: undefined })).toBe(
      'The card you paid with',
    );
  });

  it('writes the cancel email with the refund and the full breakdown', () => {
    const email = cancelEmail(cancel);
    expect(email).toMatchObject({
      subject: 'Your RALLY order RLY-7F3A has been cancelled',
      preheader: 'Order RLY-7F3A is cancelled and $118.80 is refunded.',
      heading: 'ORDER CANCELLED',
      reference: 'Order No. RLY-7F3A',
      greeting: 'Hello Jamie,',
      paragraphs: [
        'We have cancelled your order RLY-7F3A as you asked. Nothing was shipped and the full amount has been refunded. You can see the details below.',
      ],
      note: 'The amount goes back to the card you paid with. Banks can take up to 14 days to show it.',
    });
    expect(email.blocks).toEqual([
      {
        title: 'REFUND',
        rows: [
          { label: 'Visa **** **** **** 4242' },
          { label: 'Refunded on December 19, 2026' },
        ],
        total: { label: 'Total', value: '$118.80' },
      },
      {
        title: 'BREAKDOWN',
        rows: [
          { label: 'Nike Men Air Force 1 White Shoes × 1', value: '$110.00' },
          // A missing delivery fee shows as $0.00.
          { label: 'Delivery', value: '$0.00' },
          { label: 'Tax', value: '$8.80' },
        ],
        total: { label: 'Total', value: '$118.80' },
        footnote: '*Taxes included',
      },
    ]);
    expect(email.links.map(({ path }) => path)).toEqual([
      '/orders',
      '/support/requests',
    ]);
  });

  it('names the size of each line, and only the product when a line has none', () => {
    const labels = (email: ReturnType<typeof customerEmail>) =>
      email.blocks
        .find(({ title }) => title === 'BREAKDOWN')!
        .rows.map(({ label }) => label)
        .filter((label) => label.includes('×'));
    const expected = [
      'Court shoe (size 41) × 1',
      'Court shoe (size 42) × 1',
      'Court shoe × 1',
    ];
    const shoes = [{ size: '41' }, { size: '42' }, {}].map((size) => ({
      productName: 'Court shoe',
      ...size,
      quantity: 1,
    }));
    expect(
      labels(
        cancelEmail({
          ...cancel,
          items: shoes.map((shoe) => ({ ...shoe, lineTotal: '50.00' })),
        }),
      ),
    ).toEqual(expected);
    expect(
      labels(
        refundEmail({
          ...refund,
          items: shoes.map((shoe) => ({
            ...shoe,
            unitPricePaid: '50.00',
            refundAmount: '54.00',
          })),
        }),
      ),
    ).toEqual(expected);
  });

  it('promises no refund and says no payment was taken when none was ever taken', () => {
    const email = cancelEmail({
      ...cancel,
      refunded: false,
      paymentTaken: false,
    });
    expect(email.preheader).toBe('Order RLY-7F3A is cancelled.');
    expect(email.paragraphs).toEqual([
      'We have cancelled your order RLY-7F3A as you asked. Nothing was shipped. You can see the details below.',
    ]);
    expect(email.note).toBeUndefined();
    expect(email.blocks.map(({ title }) => title)).toEqual(['ORDER SUMMARY']);
    expect(email.blocks[0].footnote).toBe(
      'No payment was taken for this order. *Taxes included',
    );
    const text = renderEmailText(email, 'http://localhost:5173');
    expect(text).toContain('No payment was taken for this order.');
    expect(text).not.toMatch(/refund/i);
  });

  it('keeps the BREAKDOWN of an order whose payment was already refunded', () => {
    const email = cancelEmail({
      ...cancel,
      refunded: false,
      paymentTaken: true,
    });
    expect(email.blocks.map(({ title }) => title)).toEqual(['BREAKDOWN']);
    expect(email.blocks[0].footnote).toBe('*Taxes included');
    expect(renderEmailText(email, 'http://localhost:5173')).not.toMatch(
      /refund/i,
    );
  });

  it('keeps the cancel breakdown adding up to the total for an order saved otherwise', () => {
    const email = cancelEmail({
      ...cancel,
      subtotal: '100.00',
      taxAmount: '8.00',
      totalAmount: '108.00',
    });
    expect(email.blocks[1].rows).toContainEqual({
      label: 'Order adjustment',
      value: '-$10.00',
    });
  });

  it('writes the refund email with the same amounts as the refund', () => {
    const email = refundEmail(refund);
    expect(email).toMatchObject({
      subject: 'Your refund for return RET-BA3C has been approved',
      preheader: '$59.40 is refunded for return RET-BA3C.',
      heading: 'REFUND APPROVED',
      reference: 'Return No. RET-BA3C · Order No. RLY-7F3A',
      greeting: 'Hello Jamie,',
      paragraphs: [
        'Your refund has been approved. We have received the items you returned and refunded $59.40 to the card you paid with for order RLY-7F3A.',
      ],
      note: 'The amount goes back to the card you paid with. Banks can take up to 14 days to show it.',
    });
    expect(email.blocks[0]).toEqual({
      title: 'REFUND',
      rows: [
        { label: 'Visa **** **** **** 4242' },
        { label: 'Refunded on December 19, 2026' },
      ],
      total: { label: 'Total', value: '$59.40' },
    });
    expect(email.blocks[1]).toEqual({
      title: 'BREAKDOWN',
      rows: [
        { label: 'Nike Men White Egoli FG Sports Shoes × 1', value: '$55.00' },
        { label: 'Tax', value: '$4.40' },
      ],
      total: { label: 'Total', value: '$59.40' },
      footnote:
        '*Taxes included. Refunds use the price you paid, discount included. Delivery is not refunded on returns.',
    });
    expect(email.links.map(({ path }) => path)).toEqual([
      '/orders',
      '/returns',
      '/support/requests',
    ]);
  });

  it('writes the rejection email with the reason as plain text', () => {
    const email = rejectionEmail({
      kind: 'rejection',
      returnNumber: 'RET-BA3C',
      orderNumber: 'RLY-7F3A',
      fullName: 'Jamie Doe',
      reason: 'Worn & <b>washed</b>',
    });
    expect(email).toMatchObject({
      subject: 'Update on your return request RET-BA3C',
      preheader: 'Your return RET-BA3C was not accepted.',
      heading: 'RETURN REJECTED',
      reference: 'Return No. RET-BA3C · Order No. RLY-7F3A',
      greeting: 'Hello Jamie,',
      paragraphs: [
        'We have reviewed your return request and could not accept it, so no refund was made.',
      ],
      note: 'If you have a question, open a support request from your account.',
      blocks: [{ title: 'REASON', rows: [{ label: 'Worn & <b>washed</b>' }] }],
    });
    const html = renderEmailHtml(email, 'http://localhost:5173');
    expect(html).toContain('Worn &amp; &lt;b&gt;washed&lt;/b&gt;');
    expect(html).not.toContain('<b>washed');
    expect(html).toContain('href="http://localhost:5173/returns"');
  });

  it('builds the email for each kind of data', () => {
    expect(customerEmail(cancel).heading).toBe('ORDER CANCELLED');
    expect(customerEmail(refund).heading).toBe('REFUND APPROVED');
  });

  it('dates the refund in Istanbul, whatever the server time zone', () => {
    // 22:30 UTC on 19 December is already 01:30 on 20 December in Istanbul.
    const late = refundEmail({
      ...refund,
      refundedAt: '2026-12-19T22:30:00.000Z',
    });
    expect(late.blocks[0].rows[1]).toEqual({
      label: 'Refunded on December 20, 2026',
    });
  });
});
