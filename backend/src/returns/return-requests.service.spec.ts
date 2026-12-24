import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { createReturnsDb } from '../../test/helpers/returns-db.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ReturnRequestsService } from './return-requests.service.js';

/** SCRUM-45. Return requests: own orders, delivered items, the 30-day window and quantities. */
describe('ReturnRequestsService', () => {
  const OWNER = 'customer-1';
  const OTHER = 'customer-2';
  // Bought on 1 December 2026 at 10:00 in Istanbul.
  const boughtAt = new Date('2026-12-01T07:00:00.000Z');
  const day30 = new Date('2026-12-31T20:59:00.000Z');
  const day31 = new Date('2026-12-31T21:00:00.000Z');

  function setup(
    options: { deliveryStatuses?: Array<'delivered' | 'in_transit'> } = {},
  ) {
    const db = createReturnsDb([{ id: OWNER }, { id: OTHER }]);
    // 2 × $20.00 + 1 × $15.50 = $55.50; tax 8% = $4.44; delivery $8.00; total $67.94.
    const { order, items } = db.addOrder({
      userId: OWNER,
      status: 'delivered',
      createdAt: boughtAt,
      deliveryStatuses: options.deliveryStatuses ?? ['delivered', 'delivered'],
      items: [
        {
          productId: 7n,
          quantity: 2,
          unitPricePaid: '20.00',
          productName: 'Ball',
        },
        {
          productId: 4n,
          quantity: 1,
          unitPricePaid: '15.50',
          productName: 'Cap',
        },
      ],
    });
    const service = new ReturnRequestsService(
      db.prisma as unknown as PrismaService,
    );
    const ask = (
      wanted: Array<[bigint, number]>,
      now = day30,
      userId = OWNER,
      orderId = order.id,
    ) =>
      service.requestReturn(
        userId,
        orderId,
        {
          items: wanted.map(([id, quantity]) => ({
            orderItemId: id.toString(),
            quantity,
          })),
          reason: 'Too small',
        },
        now,
      );
    return { db, service, order, ball: items[0], cap: items[1], ask };
  }

  it('saves a requested return with the price paid and its share of the tax', async () => {
    const { db, ask, ball, order } = setup();

    const created = await ask([[ball.id, 1]]);

    // The ball line's tax share is $3.20 (= 8% of $40.00), so one ball refunds $20.00 + $1.60.
    expect(created).toMatchObject({
      orderId: order.id.toString(),
      orderNumber: order.orderNumber,
      status: 'requested',
      reason: 'Too small',
      itemsTotal: 20,
      taxTotal: 1.6,
      refundAmount: 21.6,
      refundedAt: null,
      rejectionReason: null,
      items: [
        {
          orderItemId: ball.id.toString(),
          productId: '7',
          productName: 'Ball',
          quantity: 1,
          unitPricePaid: 20,
          priceTotal: 20,
          taxShare: 1.6,
          refundAmount: 21.6,
        },
      ],
    });
    expect(created.returnNumber).toMatch(/^RET-[0-9A-F]{16}$/);
    expect(db.tables.returnItems).toEqual([
      expect.objectContaining({
        orderItemId: ball.id,
        productId: 7n,
        quantity: 1,
        unitPricePaid: '20.00',
        refundAmount: '21.60',
        stockRestored: false,
      }),
    ]);
  });

  it('locks the order row before reading what was already returned', async () => {
    const { db, ask, ball, order } = setup();
    await ask([[ball.id, 1]]);
    expect(db.locks).toEqual([order.id]);
    expect(db.prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      db.prisma.returnRequest.findMany.mock.invocationCallOrder[0],
    );
  });

  it.each([
    ['someone else’s order', OTHER, undefined],
    ['an unknown order', OWNER, 999n],
  ])('answers 404 to %s', async (_case, userId, orderId) => {
    const { db, ask, ball } = setup();
    await expect(ask([[ball.id, 1]], day30, userId, orderId)).rejects.toThrow(
      new NotFoundException('Order not found.'),
    );
    expect(db.tables.returnRequests).toEqual([]);
  });

  it('answers 409 "cancelled" to a cancelled order, before the item, window and delivery checks', async () => {
    const { db, ask, ball } = setup();
    db.tables.orders[0].status = 'cancelled';
    for (const delivery of db.tables.deliveries) delivery.status = 'cancelled';

    const refused = new ConflictException(
      'This order was cancelled, so it cannot be returned.',
    );
    await expect(ask([[ball.id, 1]])).rejects.toThrow(refused);
    // Even past day 30 and with an item of another order, the reason is the cancel.
    await expect(ask([[999n, 1]], day31)).rejects.toThrow(refused);
    // Someone else's cancelled order is still not found.
    await expect(ask([[ball.id, 1]], day30, OTHER)).rejects.toThrow(
      new NotFoundException('Order not found.'),
    );
    expect(db.tables.returnRequests).toEqual([]);
  });

  it('answers 400 to an item of another order', async () => {
    const { ask } = setup();
    await expect(ask([[999n, 1]])).rejects.toThrow(BadRequestException);
  });

  it('allows the last minute of day 30 and refuses the first minute of day 31', async () => {
    const { ask, ball } = setup();
    await expect(ask([[ball.id, 1]], day30)).resolves.toMatchObject({
      status: 'requested',
    });

    const late = setup();
    await expect(late.ask([[late.ball.id, 1]], day31)).rejects.toThrow(
      new ConflictException(
        'Returns for this order closed on January 1, 2027.',
      ),
    );
    expect(late.db.tables.returnRequests).toEqual([]);
  });

  it('refuses an item that is not delivered yet, and allows it once delivered', async () => {
    const shipping = setup({ deliveryStatuses: ['in_transit', 'delivered'] });
    await expect(shipping.ask([[shipping.ball.id, 1]])).rejects.toThrow(
      new ConflictException(
        'Ball has not been delivered yet, so it cannot be returned.',
      ),
    );

    const delivered = setup({ deliveryStatuses: ['delivered', 'delivered'] });
    await expect(
      delivered.ask([[delivered.ball.id, 1]]),
    ).resolves.toMatchObject({ status: 'requested' });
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
    'refuses a return when the payment is %s, and creates nothing',
    async (_payment, breakPayment) => {
      const { db, ask, ball } = setup();
      breakPayment(db);
      const before = structuredClone(db.tables);

      // The existing reasons still come first; the payment is checked last.
      await expect(ask([[ball.id, 3]])).rejects.toThrow(
        'You can return at most 2 more of Ball.',
      );
      await expect(ask([[ball.id, 1]])).rejects.toThrow(
        new ConflictException(
          'This order has no successful payment, so it cannot be returned for a refund.',
        ),
      );
      expect(db.tables).toEqual(before);
      expect(db.tables.returnRequests).toEqual([]);
    },
  );

  it('allows up to the quantity bought and refuses one more', async () => {
    const { ask, ball } = setup();
    await expect(ask([[ball.id, 3]])).rejects.toThrow(
      new ConflictException('You can return at most 2 more of Ball.'),
    );
    await expect(ask([[ball.id, 2]])).resolves.toMatchObject({
      refundAmount: 43.2,
    });
  });

  it('counts units already in a request and frees the units of a rejected one', async () => {
    const { db, ask, ball } = setup();
    await ask([[ball.id, 1]]);
    await expect(ask([[ball.id, 2]])).rejects.toThrow(
      new ConflictException('You can return at most 1 more of Ball.'),
    );

    db.tables.returnRequests[0].status = 'rejected';
    await expect(ask([[ball.id, 2]])).resolves.toMatchObject({
      refundAmount: 43.2,
    });
    await expect(ask([[ball.id, 1]])).rejects.toThrow(
      new ConflictException(
        'Every unit of Ball is already in a return request.',
      ),
    );
  });

  it('refuses the whole request when one item is refused, and saves nothing', async () => {
    const { db, ask, ball, cap } = setup();
    await expect(
      ask([
        [ball.id, 1],
        [cap.id, 2],
      ]),
    ).rejects.toThrow(ConflictException);
    expect(db.tables.returnRequests).toEqual([]);
    expect(db.tables.returnItems).toEqual([]);
  });

  it('never refunds more than subtotal + tax, however the units are split', async () => {
    const { db, ask, ball, cap, order } = setup();
    await ask([[ball.id, 1]]);
    await ask([[cap.id, 1]]);
    await ask([[ball.id, 1]]);

    const refunded = db.tables.returnItems.reduce(
      (sum, item) => sum + Math.round(Number(item.refundAmount) * 100),
      0,
    );
    const paid = Math.round(Number(order.totalAmount) * 100);
    const delivery = Math.round(Number(order.deliveryFee) * 100);
    expect(refunded).toBe(paid - delivery);
    expect(refunded).toBe(5550 + 444);
  });

  it('lists only the customer’s own requests, newest first', async () => {
    const { service, ask, ball, cap } = setup();
    const first = await ask([[ball.id, 1]], new Date('2026-12-02T10:00:00Z'));
    const second = await ask([[cap.id, 1]], new Date('2026-12-03T10:00:00Z'));

    const mine = await service.listForCustomer(OWNER);
    expect(mine.map(({ returnNumber }) => returnNumber)).toEqual([
      second.returnNumber,
      first.returnNumber,
    ]);
    await expect(service.listForCustomer(OTHER)).resolves.toEqual([]);
  });

  it('shows the rejection reason saved in the rejection notification', async () => {
    const { db, service, ask, ball, order } = setup();
    const created = await ask([[ball.id, 1]]);
    db.tables.returnRequests[0].status = 'rejected';
    db.tables.notifications.push({
      id: 900n,
      userId: OWNER,
      type: 'refund',
      title: `Return ${created.returnNumber} rejected`,
      body: 'The ball was used.',
      orderId: order.id,
      emailedAt: null,
      createdAt: new Date(),
    });

    const [shown] = await service.listForCustomer(OWNER);
    expect(shown.rejectionReason).toBe('The ball was used.');
  });
});
