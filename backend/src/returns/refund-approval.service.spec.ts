import { ConflictException, NotFoundException } from '@nestjs/common';
import { createReturnsDb } from '../../test/helpers/returns-db.js';
import type { CustomerNoticeMailer } from '../mail/customer-notice.mailer.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { StockService } from '../stock/stock.service.js';
import { RefundApprovalService } from './refund-approval.service.js';
import { ReturnRequestsService } from './return-requests.service.js';

/** SCRUM-46. The sales manager receives a returned product, then approves or rejects the refund. */
describe('RefundApprovalService', () => {
  const OWNER = 'customer-1';
  const SALES = 'sales-1';
  const boughtAt = new Date('2026-12-01T07:00:00.000Z');
  const now = new Date('2026-12-10T09:00:00.000Z');

  async function setup() {
    const db = createReturnsDb([
      { id: OWNER, email: 'owner@example.invalid', fullName: 'Ada Owner' },
      { id: SALES, role: 'sales_manager', fullName: 'Sam Sales' },
    ]);
    // 2 × $20.00 (product 7) + 1 × $15.50 (product 4): tax $4.44, delivery $8.00.
    const { order, items } = db.addOrder({
      userId: OWNER,
      status: 'delivered',
      createdAt: boughtAt,
      deliveryStatuses: ['delivered', 'delivered'],
      cardBrand: 'Visa',
      cardLast4: '4242',
      items: [
        {
          productId: 7n,
          variantId: null,
          quantity: 2,
          unitPricePaid: '20.00',
          productName: 'Ball',
          stock: 3,
          popularity: 9,
        },
        {
          productId: 4n,
          variantId: null,
          quantity: 1,
          unitPricePaid: '15.50',
          productName: 'Cap',
          stock: 0,
          popularity: 4,
        },
      ],
    });
    const enqueue = vi.fn();
    const prisma = db.prisma as unknown as PrismaService;
    const requests = new ReturnRequestsService(prisma);
    const refunds = new RefundApprovalService(prisma, new StockService(), {
      enqueue,
    } as unknown as CustomerNoticeMailer);
    const ask = async (wanted: Array<[bigint, number]>) =>
      BigInt(
        (
          await requests.requestReturn(
            OWNER,
            order.id,
            {
              items: wanted.map(([id, quantity]) => ({
                orderItemId: id.toString(),
                quantity,
              })),
              reason: 'Too small',
            },
            now,
          )
        ).id,
      );
    return { db, refunds, enqueue, order, ball: items[0], cap: items[1], ask };
  }

  const product = (db: ReturnType<typeof createReturnsDb>, id: bigint) =>
    db.tables.products.find((row) => row.id === id)!;

  it('refuses to approve before the product is received, and changes nothing', async () => {
    const { db, refunds, enqueue, ask, ball } = await setup();
    const id = await ask([[ball.id, 1]]);
    const before = structuredClone(db.tables);

    await expect(refunds.approve(id, SALES, now)).rejects.toThrow(
      ConflictException,
    );
    expect(db.tables).toEqual(before);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('waits for the whole order to be delivered before approving, then approves once', async () => {
    const { db, refunds, enqueue, ask, ball, order } = await setup();
    // The ball is delivered, the cap is still on its way, so the order is still processing.
    db.tables.orders[0].status = 'processing';
    db.tables.deliveries[1].status = 'processing';

    // The customer may ask to return the delivered ball, and the store may receive it.
    const id = await ask([[ball.id, 1]]);
    // Still requested: the existing "mark it received first" answer comes before the new one.
    await expect(refunds.approve(id, SALES, now)).rejects.toThrow(
      'Mark the return as received before approving the refund',
    );
    await expect(refunds.markReceived(id, now)).resolves.toMatchObject({
      status: 'received',
      orderStatus: 'processing',
    });

    const before = structuredClone(db.tables);
    await expect(refunds.approve(id, SALES, now)).rejects.toThrow(
      new ConflictException(
        `Order ${order.orderNumber} is not fully delivered yet. Approve this refund once the whole order is delivered.`,
      ),
    );
    // The return, the stock, the refunds and the payment are all unchanged.
    expect(db.tables).toEqual(before);
    expect(db.tables.returnRequests[0].status).toBe('received');
    expect(db.tables.refunds).toEqual([]);
    expect(db.tables.payments[0].status).toBe('succeeded');
    expect(enqueue).not.toHaveBeenCalled();

    // The cap is delivered: the order is delivered and the refund goes through, once.
    db.tables.orders[0].status = 'delivered';
    db.tables.deliveries[1].status = 'delivered';
    await expect(refunds.approve(id, SALES, now)).resolves.toMatchObject({
      status: 'refunded',
      orderStatus: 'delivered',
      refundAmount: 21.6,
    });
    expect(db.tables.refunds).toHaveLength(1);
    expect(product(db, 7n).stockQuantity).toBe(4);
    expect(enqueue).toHaveBeenCalledTimes(1);

    await expect(refunds.approve(id, SALES, now)).rejects.toThrow(
      new ConflictException('This refund was already approved.'),
    );
    expect(db.tables.refunds).toHaveLength(1);
  });

  it('approves a received return: stock back, refund saved, popularity kept, customer told', async () => {
    const { db, refunds, enqueue, ask, ball, order } = await setup();
    const id = await ask([[ball.id, 1]]);
    await refunds.markReceived(id, now);
    enqueue.mockImplementation(() => {
      expect(db.inTransaction).toBe(false);
    });

    const shown = await refunds.approve(id, SALES, now);

    expect(shown).toMatchObject({
      status: 'refunded',
      refundAmount: 21.6,
      itemsTotal: 20,
      taxTotal: 1.6,
      resolvedBy: 'Sam Sales',
      refundedAt: now.toISOString(),
      emailSentAt: null,
    });
    expect(product(db, 7n)).toEqual({
      id: 7n,
      stockQuantity: 4,
      popularity: 9,
    });
    expect(db.tables.returnItems[0]).toMatchObject({
      stockRestored: true,
      stockRestoredAt: now,
    });
    const [refund] = db.tables.refunds;
    expect(refund).toMatchObject({
      returnRequestId: id,
      orderId: order.id,
      paymentId: db.tables.payments[0].id,
      approvedBy: SALES,
      amount: '21.60',
      status: 'succeeded',
    });
    expect(db.tables.returnRequests[0]).toMatchObject({
      status: 'refunded',
      resolvedBy: SALES,
      resolvedAt: now,
    });
    // Only one of the three units came back, so the payment stays succeeded.
    expect(db.tables.payments[0].status).toBe('succeeded');

    const notification = db.tables.notifications.at(-1)!;
    expect(notification).toMatchObject({ userId: OWNER, type: 'refund' });
    expect(notification.body).toContain('Refunded amount: $21.60');
    // Plain data only; the mailer builds the email after the commit.
    expect(enqueue).toHaveBeenCalledExactlyOnceWith({
      to: 'owner@example.invalid',
      name: 'Ada Owner',
      content: {
        kind: 'refund',
        returnNumber: shown.returnNumber,
        orderNumber: order.orderNumber,
        fullName: 'Ada Owner',
        card: { brand: 'Visa', last4: '4242' },
        refundedAt: now.toISOString(),
        items: [
          {
            productName: 'Ball',
            quantity: 1,
            unitPricePaid: '20.00',
            refundAmount: '21.60',
          },
        ],
      },
      notificationId: notification.id,
      refundId: refund.id,
    });
  });

  it('names the size bought in the notification and the email', async () => {
    const { db, refunds, enqueue, ask, ball, cap } = await setup();
    ball.productSize = '42';
    const id = await ask([
      [ball.id, 1],
      [cap.id, 1],
    ]);
    await refunds.markReceived(id, now);
    await refunds.approve(id, SALES, now);

    const { items } = enqueue.mock.calls[0][0].content;
    expect(items[0]).toMatchObject({ productName: 'Ball', size: '42' });
    expect(items[1]).not.toHaveProperty('size');
    const [{ body }] = db.tables.notifications;
    expect(body).toContain('- Ball (size 42): ');
    expect(body).toContain('- Cap: ');
  });

  it('never approves twice and puts the stock back only once', async () => {
    const { db, refunds, enqueue, ask, ball } = await setup();
    const id = await ask([[ball.id, 2]]);
    await refunds.markReceived(id, now);
    await refunds.approve(id, SALES, now);
    const afterFirst = structuredClone(db.tables);

    await expect(refunds.approve(id, SALES, now)).rejects.toThrow(
      new ConflictException('This refund was already approved.'),
    );
    expect(db.tables).toEqual(afterFirst);
    expect(product(db, 7n).stockQuantity).toBe(5);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('marks the payment refunded only when every unit of the order is refunded', async () => {
    const { db, refunds, ask, ball, cap } = await setup();
    const first = await ask([[ball.id, 2]]);
    await refunds.markReceived(first, now);
    await refunds.approve(first, SALES, now);
    expect(db.tables.payments[0].status).toBe('succeeded');

    const last = await ask([[cap.id, 1]]);
    await refunds.markReceived(last, now);
    await refunds.approve(last, SALES, now);
    expect(db.tables.payments[0].status).toBe('refunded');

    // Both refunds together are exactly subtotal + tax: never the delivery fee.
    const refunded = db.tables.refunds.reduce(
      (sum, row) => sum + Math.round(Number(row.amount) * 100),
      0,
    );
    expect(refunded).toBe(5550 + 444);
  });

  it('refunds a second and a third return of the same order from its succeeded payment', async () => {
    const { db, refunds, ask, ball, cap, order } = await setup();
    // An earlier failed attempt comes first; the refunds must point at the succeeded payment.
    db.tables.payments.unshift({
      id: 0n,
      orderId: order.id,
      status: 'failed',
      amount: order.totalAmount,
    });
    const paid = db.tables.payments[1];

    for (const wanted of [
      [[ball.id, 1]],
      [[ball.id, 1]],
      [[cap.id, 1]],
    ] as Array<Array<[bigint, number]>>) {
      // The payment stays succeeded until the last unit, so every return still goes through.
      expect(paid.status).toBe('succeeded');
      const id = await ask(wanted);
      await refunds.markReceived(id, now);
      await expect(refunds.approve(id, SALES, now)).resolves.toMatchObject({
        status: 'refunded',
      });
    }

    expect(db.tables.refunds.map(({ paymentId }) => paymentId)).toEqual([
      paid.id,
      paid.id,
      paid.id,
    ]);
    expect(db.tables.payments.map(({ status }) => status)).toEqual([
      'failed',
      'refunded',
    ]);
  });

  it('never refunds more than the payment took, counting the earlier refunds too', async () => {
    const { db, refunds, enqueue, ask, ball, cap } = await setup();
    // Made by hand: normal checkout writes one payment of the full total. $43.20 is two balls.
    db.tables.payments[0].amount = '43.20';
    const balls = [await ask([[ball.id, 1]]), await ask([[ball.id, 1]])];
    const last = await ask([[cap.id, 1]]);
    for (const id of [...balls, last]) await refunds.markReceived(id, now);

    // Two refunds of $21.60 are exactly what was paid. The cap would go over it.
    for (const id of balls) {
      await expect(refunds.approve(id, SALES, now)).resolves.toMatchObject({
        status: 'refunded',
      });
    }
    enqueue.mockClear();
    const before = structuredClone(db.tables);
    await expect(refunds.approve(last, SALES, now)).rejects.toThrow(
      new ConflictException(
        'This refund would give back more than was paid for this order, so it cannot be approved. Check its payment first.',
      ),
    );
    // The return, the stock, the refunds, the payment and the notifications are unchanged.
    expect(db.tables).toEqual(before);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it.each([
    [
      'smaller than the refund',
      (db: ReturnType<typeof createReturnsDb>) => {
        db.tables.payments[0].amount = '5.00';
      },
      'This refund would give back more than was paid for this order, so it cannot be approved. Check its payment first.',
    ],
    [
      'taken twice',
      (db: ReturnType<typeof createReturnsDb>) => {
        const [paid] = db.tables.payments;
        db.tables.payments.push({ ...paid, id: paid.id + 100n });
      },
      'This order has more than one successful payment, so it cannot be refunded here. Check its payments first.',
    ],
  ])(
    'does not approve a refund when the payment was %s; reject still closes the return',
    async (_case, changePayments, reason) => {
      const { db, refunds, enqueue, ask, ball, cap } = await setup();
      changePayments(db);
      // Everything comes back, so without the check every payment would become refunded.
      const id = await ask([
        [ball.id, 2],
        [cap.id, 1],
      ]);
      await refunds.markReceived(id, now);
      const before = structuredClone(db.tables);

      await expect(refunds.approve(id, SALES, now)).rejects.toThrow(
        new ConflictException(reason),
      );
      expect(db.tables).toEqual(before);
      expect(enqueue).not.toHaveBeenCalled();

      await expect(
        refunds.reject(id, SALES, 'The payment has to be checked.', now),
      ).resolves.toMatchObject({ status: 'rejected' });
      expect(db.tables.refunds).toEqual([]);
      expect(db.tables.products).toEqual(before.products);
      expect(db.tables.payments).toEqual(before.payments);
    },
  );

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
    'neither receives nor approves a return once the payment is %s; reject still closes it',
    async (_payment, breakPayment) => {
      const { db, refunds, enqueue, ask, ball, cap } = await setup();
      // Both requests were made while the payment was still fine.
      const requested = await ask([[ball.id, 1]]);
      const received = await ask([[cap.id, 1]]);
      await refunds.markReceived(received, now);
      breakPayment(db);
      const before = structuredClone(db.tables);
      const noPayment = new ConflictException(
        'This order has no successful payment, so it cannot be refunded.',
      );

      await expect(refunds.markReceived(requested, now)).rejects.toThrow(
        noPayment,
      );
      await expect(refunds.approve(received, SALES, now)).rejects.toThrow(
        noPayment,
      );
      // The existing reasons still come first.
      await expect(refunds.markReceived(received, now)).rejects.toThrow(
        'This return is already marked as received.',
      );
      await expect(refunds.approve(requested, SALES, now)).rejects.toThrow(
        'Mark the return as received before approving the refund',
      );
      expect(db.tables).toEqual(before);
      expect(enqueue).not.toHaveBeenCalled();

      // Reject never restocks or refunds, so it stays possible: it is how such a request closes.
      for (const id of [requested, received]) {
        await expect(
          refunds.reject(id, SALES, 'No payment was taken.', now),
        ).resolves.toMatchObject({ status: 'rejected' });
      }
      expect(db.tables.refunds).toEqual([]);
      expect(db.tables.products).toEqual(before.products);
    },
  );

  it('rolls everything back when a later step fails, and sends no email', async () => {
    const { db, refunds, enqueue, ask, ball } = await setup();
    const id = await ask([[ball.id, 1]]);
    await refunds.markReceived(id, now);
    const before = structuredClone(db.tables);
    db.prisma.refund.create.mockRejectedValueOnce(new Error('disk full'));

    await expect(refunds.approve(id, SALES, now)).rejects.toThrow('disk full');
    expect(db.tables).toEqual(before);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('puts each returned line back in the size that was bought', async () => {
    const { db, refunds, ask, ball, cap } = await setup();
    // The ball was bought in a size; the cap has none.
    db.tables.orderItems.find(({ id }) => id === ball.id)!.variantId = 70n;
    db.tables.productVariants.push(
      { id: 70n, productId: 7n, size: 'S', stockQuantity: 0 },
      { id: 71n, productId: 7n, size: 'M', stockQuantity: 3 },
    );
    const putBack = vi.spyOn(StockService.prototype, 'putBack');
    const id = await ask([
      [ball.id, 2],
      [cap.id, 1],
    ]);
    await refunds.markReceived(id, now);
    await refunds.approve(id, SALES, now);

    expect(putBack).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      [
        { productId: 7n, variantId: 70n, quantity: 2 },
        { productId: 4n, variantId: null, quantity: 1 },
      ],
      { lowerPopularity: false },
    );
    expect(
      db.tables.productVariants.map(({ stockQuantity }) => stockQuantity),
    ).toEqual([2, 3]);
    expect(product(db, 7n)).toMatchObject({ stockQuantity: 5 });
    expect(product(db, 4n)).toMatchObject({ stockQuantity: 1 });
    putBack.mockRestore();
  });

  it('locks the order row before approving', async () => {
    const { db, refunds, ask, ball, order } = await setup();
    const id = await ask([[ball.id, 1]]);
    await refunds.markReceived(id, now);
    db.locks.length = 0;
    await refunds.approve(id, SALES, now);
    expect(db.locks).toEqual([order.id]);
  });

  it('locks the order row before rejecting', async () => {
    const { db, refunds, ask, ball, order } = await setup();
    const id = await ask([[ball.id, 1]]);
    await refunds.markReceived(id, now);
    db.locks.length = 0;
    db.prisma.returnRequest.updateMany.mockClear();
    await refunds.reject(id, SALES, 'The ball was used.', now);
    expect(db.locks).toEqual([order.id]);
    // The lock comes before the first write, like in approve.
    expect(db.prisma.$queryRaw.mock.invocationCallOrder.at(-1)).toBeLessThan(
      db.prisma.returnRequest.updateMany.mock.invocationCallOrder[0],
    );
  });

  it('moves requested → received once', async () => {
    const { refunds, ask, ball } = await setup();
    const id = await ask([[ball.id, 1]]);
    await expect(refunds.markReceived(id, now)).resolves.toMatchObject({
      status: 'received',
    });
    await expect(refunds.markReceived(id, now)).rejects.toThrow(
      new ConflictException('This return is already marked as received.'),
    );
  });

  it.each(['markReceived', 'approve', 'reject'] as const)(
    '%s answers 404 to an unknown request',
    async (action) => {
      const { refunds } = await setup();
      const run =
        action === 'markReceived'
          ? refunds.markReceived(999n, now)
          : action === 'approve'
            ? refunds.approve(999n, SALES, now)
            : refunds.reject(999n, SALES, 'No', now);
      await expect(run).rejects.toThrow(
        new NotFoundException('Return request not found.'),
      );
    },
  );

  it.each([false, true])(
    'rejects a request (received first: %s) with the reason as the notification body',
    async (receivedFirst) => {
      const { db, refunds, enqueue, ask, ball } = await setup();
      const id = await ask([[ball.id, 1]]);
      if (receivedFirst) await refunds.markReceived(id, now);

      const shown = await refunds.reject(id, SALES, 'The ball was used.', now);

      expect(shown).toMatchObject({
        status: 'rejected',
        rejectionReason: 'The ball was used.',
        resolvedBy: 'Sam Sales',
      });
      const notification = db.tables.notifications.at(-1)!;
      expect(notification).toMatchObject({
        type: 'refund',
        title: `Return ${shown.returnNumber} rejected`,
        body: 'The ball was used.',
      });
      expect(product(db, 7n).stockQuantity).toBe(3);
      expect(db.tables.refunds).toEqual([]);
      expect(enqueue).toHaveBeenCalledExactlyOnceWith({
        to: 'owner@example.invalid',
        name: 'Ada Owner',
        content: {
          kind: 'rejection',
          returnNumber: shown.returnNumber,
          orderNumber: shown.orderNumber,
          fullName: 'Ada Owner',
          reason: 'The ball was used.',
        },
        notificationId: notification.id,
      });
    },
  );

  it('refuses to reject a refunded request', async () => {
    const { refunds, ask, ball } = await setup();
    const id = await ask([[ball.id, 1]]);
    await refunds.markReceived(id, now);
    await refunds.approve(id, SALES, now);
    await expect(refunds.reject(id, SALES, 'Late', now)).rejects.toThrow(
      ConflictException,
    );
  });

  it('lists by status, newest first, with the customer, the days since purchase and the email time', async () => {
    const { db, refunds, ask, ball, cap } = await setup();
    const older = await ask([[ball.id, 1]]);
    db.tables.returnRequests[0].requestedAt = new Date('2026-12-05T10:00:00Z');
    const newer = await ask([[cap.id, 1]]);
    await refunds.reject(older, SALES, 'Used', now);
    db.tables.notifications.at(-1)!.emailedAt = now;

    const all = await refunds.list(undefined, now);
    expect(all.map(({ id }) => id)).toEqual([String(newer), String(older)]);
    expect(all[1]).toMatchObject({
      customer: {
        id: OWNER,
        name: 'Ada Owner',
        email: 'owner@example.invalid',
      },
      daysSincePurchase: 9,
      emailSentAt: now.toISOString(),
      rejectionReason: 'Used',
    });
    expect((await refunds.list('requested', now)).map(({ id }) => id)).toEqual([
      String(newer),
    ]);
  });
});
