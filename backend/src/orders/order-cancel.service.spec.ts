import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createReturnsDb } from '../../test/helpers/returns-db.js';
import type { Env } from '../config/env.js';
import { customerEmail } from '../mail/customer-emails.js';
import { renderEmailHtml, renderEmailText } from '../mail/email-layout.js';
import { CustomerNoticeMailer } from '../mail/customer-notice.mailer.js';
import type { MailTransport } from '../mail/mail.transport.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { StockService } from '../stock/stock.service.js';
import { cancelRefund, OrderCancelService } from './order-cancel.service.js';

/** SCRUM-44. A customer cancels their own order while everything in it is still processing. */
describe('OrderCancelService', () => {
  const OWNER = 'customer-1';
  const OTHER = 'customer-2';
  const now = new Date('2026-12-02T10:00:00Z');
  const APP_URL = 'http://localhost:5173';

  function setup(
    order: Partial<
      Parameters<ReturnType<typeof createReturnsDb>['addOrder']>[0]
    > = {},
  ) {
    const db = createReturnsDb([
      { id: OWNER, email: 'owner@example.invalid', fullName: 'Ada Owner' },
      { id: OTHER, email: 'other@example.invalid' },
    ]);
    // Two products: 2 × $20.00 and 1 × $15.50 = $55.50, tax $4.44, delivery $8.00.
    const placed = db.addOrder({
      userId: OWNER,
      items: [
        {
          productId: 7n,
          variantId: null,
          quantity: 2,
          unitPricePaid: '20.00',
          stock: 3,
          popularity: 9,
        },
        {
          productId: 4n,
          variantId: null,
          quantity: 1,
          unitPricePaid: '15.50',
          stock: 0,
          popularity: 0,
        },
      ],
      cardBrand: 'Visa',
      cardLast4: '4242',
      ...order,
    });
    const enqueue = vi.fn();
    const service = new OrderCancelService(
      db.prisma as unknown as PrismaService,
      new StockService(),
      { enqueue } as unknown as CustomerNoticeMailer,
    );
    return { db, service, enqueue, orderId: placed.order.id };
  }

  it('cancels the order, its deliveries and its payment, and puts the stock back', async () => {
    const { db, service, orderId } = setup();

    const result = await service.cancel(OWNER, orderId, now);

    expect(result).toEqual({
      id: Number(orderId),
      orderNumber: `RLY-TEST${orderId}`,
      status: 'cancelled',
      cancelledAt: now.toISOString(),
      refundedAmount: 67.94,
      paymentStatus: 'refunded',
    });
    const order = db.tables.orders[0];
    expect(order).toMatchObject({ status: 'cancelled', cancelledAt: now });
    expect(db.tables.deliveries.map(({ status }) => status)).toEqual([
      'cancelled',
      'cancelled',
    ]);
    expect(db.tables.payments[0].status).toBe('refunded');
    expect(db.tables.products).toEqual([
      // 2 units of product 7 come back and leave the popularity count; it never goes below 0.
      { id: 7n, stockQuantity: 5, popularity: 7 },
      { id: 4n, stockQuantity: 1, popularity: 0 },
    ]);
  });

  it.each([
    [
      'failed',
      (db: ReturnType<typeof createReturnsDb>) => {
        db.tables.payments[0].status = 'failed';
      },
    ],
    [
      'missing',
      (db: ReturnType<typeof createReturnsDb>) => {
        db.tables.payments.length = 0;
      },
    ],
  ])(
    'cancels an order whose payment is %s without claiming a refund',
    async (payment, breakPayment) => {
      const { db, service, enqueue, orderId } = setup();
      breakPayment(db);

      const result = await service.cancel(OWNER, orderId, now);

      expect(result).toMatchObject({ status: 'cancelled', refundedAmount: 0 });
      expect(db.tables.orders[0].status).toBe('cancelled');
      expect(db.tables.products).toEqual([
        { id: 7n, stockQuantity: 5, popularity: 7 },
        { id: 4n, stockQuantity: 1, popularity: 0 },
      ]);
      expect(db.tables.payments.map(({ status }) => status)).toEqual(
        payment === 'failed' ? ['failed'] : [],
      );
      const [notification] = db.tables.notifications;
      expect(notification.body).toBe(
        `Your order RLY-TEST${orderId} was cancelled.\n` +
          'Nothing was refunded because this order has no payment to refund.',
      );
      // Nothing was ever taken: no REFUND block, and the block is an order summary.
      const [{ content }] = enqueue.mock.calls[0];
      expect(content).toMatchObject({
        kind: 'cancel',
        refunded: false,
        paymentTaken: false,
      });
      expect(customerEmail(content).blocks.map(({ title }) => title)).toEqual([
        'ORDER SUMMARY',
      ]);
    },
  );

  it('sends the size of each line to the email, and none for a line without one', async () => {
    const shoe = { productId: 7n, quantity: 1, unitPricePaid: '50.00' };
    const { service, enqueue, orderId } = setup({
      items: [
        { ...shoe, productSize: '41' },
        { ...shoe, productSize: '42' },
        { ...shoe, productId: 4n },
      ],
    });

    await service.cancel(OWNER, orderId, now);

    const { items } = enqueue.mock.calls[0][0].content;
    expect(items.map(({ size }: { size?: string }) => size)).toEqual([
      '41',
      '42',
      undefined,
    ]);
    expect(items[2]).not.toHaveProperty('size');
  });

  it('promises no refund in the email when the payment was already refunded', async () => {
    const { db, service, enqueue, orderId } = setup();
    db.tables.payments[0].status = 'refunded';

    const result = await service.cancel(OWNER, orderId, now);

    // The status still says refunded, but this cancel refunded nothing.
    expect(result).toMatchObject({
      refundedAmount: 0,
      paymentStatus: 'refunded',
    });
    const [{ content }] = enqueue.mock.calls[0];
    expect(content).toMatchObject({
      kind: 'cancel',
      refunded: false,
      paymentTaken: true,
    });
    const email = customerEmail(content);
    expect(email.blocks.map(({ title }) => title)).toEqual(['BREAKDOWN']);
    expect(email.preheader).toBe(`Order RLY-TEST${orderId} is cancelled.`);
  });

  it('answers refunded and emails only the refunded card when a failed attempt comes first', async () => {
    const { db, service, enqueue, orderId } = setup();
    // The first attempt (Visa 4242) failed; a second card was charged.
    const [paid] = db.tables.payments;
    paid.status = 'failed';
    db.tables.payments.push({
      id: paid.id + 100n,
      orderId,
      status: 'succeeded',
      amount: paid.amount,
      cardBrand: 'Mastercard',
      cardLast4: '4444',
    });

    const result = await service.cancel(OWNER, orderId, now);

    expect(result).toMatchObject({
      refundedAmount: 67.94,
      paymentStatus: 'refunded',
    });
    expect(db.tables.payments.map(({ status }) => status)).toEqual([
      'failed',
      'refunded',
    ]);
    const [{ content }] = enqueue.mock.calls[0];
    expect(content.card).toEqual({ brand: 'Mastercard', last4: '4444' });
    const parts = customerEmail(content);
    for (const body of [
      renderEmailText(parts, APP_URL),
      renderEmailHtml(parts, APP_URL),
    ]) {
      expect(body).toContain('Mastercard **** **** **** 4444');
      expect(body).not.toContain('Visa');
      expect(body).not.toContain('4242');
    }
  });

  // Normal checkout always writes one payment of the full total. These rows are made by hand.
  const paymentsThatDoNotMatch: Array<
    [string, (db: ReturnType<typeof createReturnsDb>) => void]
  > = [
    [
      'one payment smaller than the total',
      (db) => {
        db.tables.payments[0].amount = '5.00';
      },
    ],
    [
      'one payment bigger than the total',
      (db) => {
        db.tables.payments[0].amount = '67.95';
      },
    ],
    [
      'two full payments',
      (db) => {
        const [paid] = db.tables.payments;
        db.tables.payments.push({ ...paid, id: paid.id + 100n });
      },
    ],
  ];

  it.each(paymentsThatDoNotMatch)(
    'answers 409 to a cancel with %s and changes nothing',
    async (_case, changePayments) => {
      const { db, service, enqueue, orderId } = setup();
      changePayments(db);
      const before = structuredClone(db.tables);

      await expect(service.cancel(OWNER, orderId, now)).rejects.toThrow(
        new ConflictException(
          'This order cannot be cancelled online because its payment needs to be checked first. Please contact support.',
        ),
      );
      // The order, its deliveries, the stock, the payments and the notifications are unchanged.
      expect(db.tables).toEqual(before);
      expect(enqueue).not.toHaveBeenCalled();
    },
  );

  it('does not count a payment that was already refunded as a second one', async () => {
    const { db, service, orderId } = setup();
    const [paid] = db.tables.payments;
    db.tables.payments.push({ ...paid, id: paid.id + 100n });
    paid.status = 'refunded';

    await expect(service.cancel(OWNER, orderId, now)).resolves.toMatchObject({
      refundedAmount: 67.94,
      paymentStatus: 'refunded',
    });
  });

  it('locks the order row before reading it', async () => {
    const { db, service, orderId } = setup();
    await service.cancel(OWNER, orderId, now);
    expect(db.locks).toEqual([orderId]);
    expect(db.prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      db.prisma.order.findUnique.mock.invocationCallOrder[0],
    );
  });

  it('saves an order notification and emails it only after the transaction', async () => {
    const { db, service, enqueue, orderId } = setup();
    enqueue.mockImplementation(() => {
      expect(db.inTransaction).toBe(false);
    });

    await service.cancel(OWNER, orderId, now);

    const [notification] = db.tables.notifications;
    expect(notification).toMatchObject({
      userId: OWNER,
      type: 'order',
      title: `Order RLY-TEST${orderId} cancelled`,
      orderId,
    });
    expect(notification.body).toContain('Refunded amount: $67.94');
    // Plain data only; the mailer builds the email from it after the commit.
    expect(enqueue).toHaveBeenCalledExactlyOnceWith({
      to: 'owner@example.invalid',
      name: 'Ada Owner',
      content: {
        kind: 'cancel',
        orderNumber: `RLY-TEST${orderId}`,
        fullName: 'Ada Owner',
        refunded: true,
        paymentTaken: true,
        card: { brand: 'Visa', last4: '4242' },
        cancelledAt: now.toISOString(),
        items: [
          { productName: 'Product 7', quantity: 2, lineTotal: '40.00' },
          { productName: 'Product 4', quantity: 1, lineTotal: '15.50' },
        ],
        subtotal: '55.50',
        deliveryFee: '8.00',
        taxAmount: '4.44',
        totalAmount: '67.94',
      },
      notificationId: notification.id,
    });
  });

  it('keeps the notification text as it was', async () => {
    const { db, service, orderId } = setup();
    await service.cancel(OWNER, orderId, now);
    expect(db.tables.notifications[0].body).toBe(
      [
        `Your order RLY-TEST${orderId} was cancelled.`,
        'Refunded amount: $67.94 (the full order total, delivery fee included).',
        'The refund goes back to the card you paid with.',
      ].join('\n'),
    );
  });

  it('treats a payment without card details like a missing card', async () => {
    const { service, enqueue, orderId } = setup({
      cardBrand: undefined,
      cardLast4: undefined,
    });
    await service.cancel(OWNER, orderId, now);
    expect(enqueue.mock.calls[0][0].content.card).toEqual({
      brand: undefined,
      last4: undefined,
    });
  });

  it('stays cancelled when the email cannot be built, and sends nothing', async () => {
    const db = createReturnsDb([
      { id: OWNER, email: 'owner@example.invalid', fullName: 'Ada Owner' },
    ]);
    const { order } = db.addOrder({
      userId: OWNER,
      items: [{ productId: 7n, quantity: 1, unitPricePaid: '20.00' }],
    });
    // A line total that is not a number makes the email builder throw after the commit.
    db.tables.orderItems[0].lineTotal = 'not a number';
    const sendMail = vi.fn();
    const mailer = new CustomerNoticeMailer(
      { sendMail } as MailTransport,
      new ConfigService<Env, true>({
        MAIL_FROM: 'RALLY Test <test@example.invalid>',
        APP_URL: 'http://localhost:5173',
      }),
      db.prisma as unknown as PrismaService,
    );
    const service = new OrderCancelService(
      db.prisma as unknown as PrismaService,
      new StockService(),
      mailer,
    );
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    try {
      await expect(service.cancel(OWNER, order.id, now)).resolves.toMatchObject(
        {
          status: 'cancelled',
          paymentStatus: 'refunded',
        },
      );
      await mailer.idle();

      expect(db.tables.orders[0].status).toBe('cancelled');
      expect(db.tables.payments[0].status).toBe('refunded');
      expect(sendMail).not.toHaveBeenCalled();
      expect(db.tables.notifications[0].emailedAt).toBeNull();
      expect(warn).toHaveBeenCalledWith('Could not build an order email.');
      expect(warn.mock.calls.flat().join(' ')).not.toContain('owner@');
    } finally {
      warn.mockRestore();
    }
  });

  it.each([
    ['someone else’s order', OTHER, undefined],
    ['an unknown order', OWNER, 999n],
  ])('answers 404 to %s and changes nothing', async (_case, userId, id) => {
    const { db, service, enqueue, orderId } = setup();
    const before = structuredClone(db.tables);

    await expect(service.cancel(userId, id ?? orderId, now)).rejects.toThrow(
      new NotFoundException('Order not found.'),
    );
    expect(db.tables).toEqual(before);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('cancels when every delivery is processing', async () => {
    const { service, orderId } = setup({
      deliveryStatuses: ['processing', 'processing'],
    });
    await expect(service.cancel(OWNER, orderId, now)).resolves.toMatchObject({
      status: 'cancelled',
    });
  });

  it('answers 409 when one delivery is in transit, though the order still says processing', async () => {
    const { db, service, enqueue, orderId } = setup({
      deliveryStatuses: ['processing', 'in_transit'],
    });
    const before = structuredClone(db.tables);

    await expect(service.cancel(OWNER, orderId, now)).rejects.toThrow(
      ConflictException,
    );
    expect(db.tables).toEqual(before);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('answers 409 to a second cancel and puts the stock back only once', async () => {
    const { db, service, orderId } = setup();
    await service.cancel(OWNER, orderId, now);
    const afterFirst = structuredClone(db.tables);

    await expect(service.cancel(OWNER, orderId, now)).rejects.toThrow(
      new ConflictException('This order is already cancelled.'),
    );
    expect(db.tables).toEqual(afterFirst);
  });

  it('rolls everything back when a later step fails', async () => {
    const { db, service, enqueue, orderId } = setup();
    const before = structuredClone(db.tables);
    db.prisma.notification.create.mockRejectedValueOnce(new Error('disk full'));

    await expect(service.cancel(OWNER, orderId, now)).rejects.toThrow(
      'disk full',
    );
    expect(db.tables).toEqual(before);
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe('cancelRefund', () => {
  it('refunds the order total when a succeeded payment was set to refunded', () => {
    const { refundedCents, text } = cancelRefund('RLY-1', 1, 6794);
    expect(refundedCents).toBe(6794);
    expect(text).toContain('Refunded amount: $67.94');
  });

  it('refunds nothing and says so when no succeeded payment was found', () => {
    expect(cancelRefund('RLY-1', 0, 6794)).toEqual({
      refundedCents: 0,
      text:
        'Your order RLY-1 was cancelled.\n' +
        'Nothing was refunded because this order has no payment to refund.',
    });
  });
});
