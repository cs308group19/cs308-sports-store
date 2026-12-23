import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { createTestJwt } from './helpers/jwt.js';
import { createReturnsDb } from './helpers/returns-db.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { JWKS } from '../src/auth/jwks.js';
import { MAIL_TRANSPORT } from '../src/mail/mail.transport.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SupabaseAdminService } from '../src/supabase/supabase-admin.service.js';

/**
 * SCRUM-44. POST /api/me/orders/:id/cancel through the real guards, validation and routing, with
 * the in-memory tables of helpers/returns-db.ts.
 */
describe('Order cancel (e2e)', () => {
  let app: INestApplication;
  let sign: Awaited<ReturnType<typeof createTestJwt>>['sign'];
  const OWNER = 'customer-1';
  const OTHER = 'customer-2';
  const OWNER_NAME = 'Ada Owner';
  const people = [
    { id: OWNER, email: 'owner@example.invalid', fullName: OWNER_NAME },
    { id: OTHER, email: 'other@example.invalid' },
    { id: 'product-manager', role: 'product_manager' as const },
    { id: 'sales-manager', role: 'sales_manager' as const },
    { id: 'support-agent', role: 'support_agent' as const },
  ];
  let db = createReturnsDb(people);
  const sendMail = vi.fn();

  beforeAll(async () => {
    const jwt = await createTestJwt();
    sign = jwt.sign;
    // The app keeps the prisma object it was given, so each test swaps the tables behind it.
    const prisma = new Proxy(
      {},
      {
        get: (_target, key) => (db.prisma as Record<PropertyKey, unknown>)[key],
      },
    );
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(JWKS)
      .useValue(jwt.jwks)
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(SupabaseAdminService)
      .useValue({ auth: {} })
      .overrideProvider(MAIL_TRANSPORT)
      .useValue({ sendMail })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  let orderId: bigint;
  beforeEach(() => {
    db = createReturnsDb(people);
    orderId = db.addOrder({
      userId: OWNER,
      items: [{ productId: 3n, quantity: 2, unitPricePaid: '20.00' }],
    }).order.id;
    sendMail.mockReset();
    sendMail.mockImplementation(({ to }: { to: { address: string } }) =>
      Promise.resolve({ accepted: [to.address] }),
    );
  });

  const server = () => request(app.getHttpServer());
  const as = async (sub: string) => `Bearer ${await sign({ sub })}`;
  const cancel = (id: string | bigint) =>
    server().post(`/api/me/orders/${id}/cancel`);

  it('answers 401 without a token', async () => {
    const res = await cancel(orderId);
    expect(res.status).toBe(401);
  });

  it.each(['product-manager', 'sales-manager', 'support-agent'])(
    'answers 403 to the %s',
    async (who) => {
      const res = await cancel(orderId).set('Authorization', await as(who));
      expect(res.status).toBe(403);
      expect(db.tables.orders[0].status).toBe('processing');
    },
  );

  it('answers 400 to an id that is not a number', async () => {
    const res = await cancel('abc').set('Authorization', await as(OWNER));
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Invalid order id.');
  });

  it.each([
    ['someone else’s order', OTHER, undefined],
    ['an unknown order', OWNER, 999n],
  ])('answers 404 to %s', async (_case, who, id) => {
    const res = await cancel(id ?? orderId).set('Authorization', await as(who));
    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Order not found.');
    expect(db.tables.orders[0].status).toBe('processing');
  });

  it('answers 409 with the reason when an item has shipped', async () => {
    db.tables.deliveries[0].status = 'in_transit';
    const res = await cancel(orderId).set('Authorization', await as(OWNER));
    expect(res.status).toBe(409);
    expect(res.body.message).toContain('already shipped');
    expect(db.tables.orders[0].status).toBe('processing');
  });

  it('answers 200 to the owner, refunds the order total and emails once after the commit', async () => {
    const res = await cancel(orderId).set('Authorization', await as(OWNER));

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    // 2 × $20.00 = $40.00, tax $3.20, delivery $8.00.
    expect(res.body).toMatchObject({
      orderNumber: `RLY-TEST${orderId}`,
      status: 'cancelled',
      refundedAmount: 51.2,
      paymentStatus: 'refunded',
    });
    await vi.waitFor(() =>
      expect(db.tables.notifications[0].emailedAt).toBeInstanceOf(Date),
    );
    expect(sendMail).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        to: { name: OWNER_NAME, address: 'owner@example.invalid' },
        subject: `Your RALLY order RLY-TEST${orderId} has been cancelled`,
      }),
    );
    const [{ text, html }] = sendMail.mock.calls[0];
    expect(text).toContain('Total: $51.20');
    expect(text).toContain('My orders: http://localhost:5173/orders');
    expect(html).toContain('<title>Your RALLY order RLY-TEST');
    expect(html).toContain('$51.20');

    const again = await cancel(orderId).set('Authorization', await as(OWNER));
    expect(again.status).toBe(409);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'failed',
      () => {
        db.tables.payments[0].status = 'failed';
      },
    ],
    [
      'missing',
      () => {
        db.tables.payments.length = 0;
      },
    ],
  ])(
    'answers 200 with nothing refunded when the payment is %s',
    async (payment, breakPayment) => {
      breakPayment();
      const res = await cancel(orderId).set('Authorization', await as(OWNER));

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'cancelled',
        refundedAmount: 0,
      });
      expect(db.tables.orders[0].status).toBe('cancelled');
      expect(db.tables.payments.map(({ status }) => status)).toEqual(
        payment === 'failed' ? ['failed'] : [],
      );
      const nothingRefunded =
        'Nothing was refunded because this order has no payment to refund.';
      expect(db.tables.notifications[0].body).toContain(nothingRefunded);
      await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
      // The email has no REFUND block and does not mention a refund at all.
      const [{ text, html }] = sendMail.mock.calls[0];
      expect(text.replace(/\s+/g, ' ')).toContain('Nothing was shipped.');
      expect(text).not.toMatch(/refund/i);
      expect(html).not.toMatch(/refund/i);
    },
  );

  it('answers refunded and emails only the refunded card when a failed attempt comes first', async () => {
    const [paid] = db.tables.payments;
    Object.assign(paid, {
      status: 'failed',
      cardBrand: 'Visa',
      cardLast4: '0005',
    });
    db.tables.payments.push({
      id: paid.id + 100n,
      orderId,
      status: 'succeeded',
      amount: paid.amount,
      cardBrand: 'Mastercard',
      cardLast4: '4444',
    });

    const res = await cancel(orderId).set('Authorization', await as(OWNER));

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'cancelled',
      refundedAmount: 51.2,
      paymentStatus: 'refunded',
    });
    expect(db.tables.payments.map(({ status }) => status)).toEqual([
      'failed',
      'refunded',
    ]);
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
    const [{ text, html }] = sendMail.mock.calls[0];
    expect(text).toContain('Total: $51.20');
    for (const body of [text, html]) {
      expect(body).toContain('Mastercard **** **** **** 4444');
      expect(body).not.toContain('Visa');
      expect(body).not.toContain('0005');
    }
  });

  it.each([
    [
      'smaller than the total',
      () => {
        db.tables.payments[0].amount = '5.00';
      },
    ],
    [
      'taken twice',
      () => {
        const [paid] = db.tables.payments;
        db.tables.payments.push({ ...paid, id: paid.id + 100n });
      },
    ],
  ])(
    'answers 409 and changes nothing when the payment is %s',
    async (_case, changePayments) => {
      changePayments();
      const before = structuredClone(db.tables);

      const res = await cancel(orderId).set('Authorization', await as(OWNER));

      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        'This order cannot be cancelled online because its payment needs to be checked first. Please contact support.',
      );
      expect(db.tables).toEqual(before);
      expect(sendMail).not.toHaveBeenCalled();
    },
  );

  it('keeps the cancel when the email fails', async () => {
    sendMail.mockRejectedValueOnce(new Error('SMTP down'));
    const res = await cancel(orderId).set('Authorization', await as(OWNER));

    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
    expect(db.tables.orders[0].status).toBe('cancelled');
    expect(db.tables.notifications[0].emailedAt).toBeNull();
  });
});
