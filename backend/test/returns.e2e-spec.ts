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
 * SCRUM-45 and SCRUM-46. Return requests and refund approval through the real guards, validation
 * and routing, with the in-memory tables of helpers/returns-db.ts.
 */
describe('Returns and refunds (e2e)', () => {
  let app: INestApplication;
  let sign: Awaited<ReturnType<typeof createTestJwt>>['sign'];
  const OWNER = 'customer-1';
  const OTHER = 'customer-2';
  const SALES = 'sales-manager';
  const people = [
    { id: OWNER, email: 'owner@example.invalid', fullName: 'Ada Owner' },
    { id: OTHER, email: 'other@example.invalid' },
    { id: 'product-manager', role: 'product_manager' as const },
    { id: SALES, role: 'sales_manager' as const, fullName: 'Sam Sales' },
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
  let ballId: bigint;
  let capId: bigint;
  beforeEach(() => {
    db = createReturnsDb(people);
    // Bought today, delivered: the return window is open.
    const placed = db.addOrder({
      userId: OWNER,
      status: 'delivered',
      createdAt: new Date(),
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
    orderId = placed.order.id;
    ballId = placed.items[0].id;
    capId = placed.items[1].id;
    sendMail.mockReset();
    sendMail.mockImplementation(({ to }: { to: { address: string } }) =>
      Promise.resolve({ accepted: [to.address] }),
    );
  });

  const server = () => request(app.getHttpServer());
  const as = async (sub: string) => `Bearer ${await sign({ sub })}`;
  const askReturn = (
    body: unknown = {
      items: [{ orderItemId: ballId.toString(), quantity: 1 }],
      reason: 'Too small',
    },
    id: string | bigint = orderId,
  ) =>
    server()
      .post(`/api/me/orders/${id}/returns`)
      .send(body as object);

  describe('POST /api/me/orders/:id/returns', () => {
    it('answers 401 without a token', async () => {
      expect((await askReturn()).status).toBe(401);
    });

    it.each(['product-manager', SALES, 'support-agent'])(
      'answers 403 to the %s',
      async (who) => {
        const res = await askReturn().set('Authorization', await as(who));
        expect(res.status).toBe(403);
        expect(db.tables.returnRequests).toEqual([]);
      },
    );

    it('answers 201 with the request, its split and no-store', async () => {
      const res = await askReturn().set('Authorization', await as(OWNER));

      expect(res.status).toBe(201);
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.body).toMatchObject({
        orderId: orderId.toString(),
        status: 'requested',
        itemsTotal: 20,
        taxTotal: 1.6,
        refundAmount: 21.6,
        items: [{ orderItemId: ballId.toString(), quantity: 1 }],
      });
      expect(typeof res.body.id).toBe('string');
    });

    it('answers 400 to an order id that is not a number', async () => {
      const res = await askReturn(undefined, 'abc').set(
        'Authorization',
        await as(OWNER),
      );
      expect(res.status).toBe(400);
    });

    it.each([
      [{ items: [], reason: 'x' }, 'Choose at least one item to return.'],
      [{ reason: 'x' }, 'items must be a list.'],
      [
        {
          items: [
            { orderItemId: '1', quantity: 1 },
            { orderItemId: '1', quantity: 1 },
          ],
          reason: 'x',
        },
        'Each item can be listed only once.',
      ],
      [
        { items: [{ orderItemId: '1', quantity: 0 }], reason: 'x' },
        'quantity must be a whole number of at least 1.',
      ],
      [
        { items: [{ orderItemId: '1', quantity: 1.5 }], reason: 'x' },
        'quantity must be a whole number of at least 1.',
      ],
      [
        { items: [{ orderItemId: '1', quantity: 1 }], reason: '   ' },
        'reason must be 1 to 1000 characters.',
      ],
      [
        {
          items: [{ orderItemId: '1', quantity: 1 }],
          reason: 'x'.repeat(1001),
        },
        'reason must be 1 to 1000 characters.',
      ],
      [
        {
          items: [{ orderItemId: '1', quantity: 1 }],
          reason: 'Too\u0000small',
        },
        'reason must not contain null bytes',
      ],
      [
        { items: [{ orderItemId: '1', quantity: 1 }], reason: 'x', refund: 5 },
        'property refund should not exist',
      ],
      [
        {
          items: [{ orderItemId: '1', quantity: 1, unitPricePaid: 1 }],
          reason: 'x',
        },
        'property unitPricePaid should not exist',
      ],
      [
        { items: [{ orderItemId: 'abc', quantity: 1 }], reason: 'x' },
        'Invalid order item id.',
      ],
    ])('answers 400 to %o', async (body, message) => {
      const res = await askReturn(body).set('Authorization', await as(OWNER));
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body.message)).toContain(message);
      expect(db.tables.returnRequests).toEqual([]);
    });

    it('answers 400 to an item of another order', async () => {
      const res = await askReturn({
        items: [{ orderItemId: '999', quantity: 1 }],
        reason: 'x',
      }).set('Authorization', await as(OWNER));
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Item 999 is not part of this order.');
    });

    it('accepts a reason with 1000 characters after trimming', async () => {
      const res = await askReturn({
        items: [{ orderItemId: ballId.toString(), quantity: 1 }],
        reason: `  ${'x'.repeat(1000)}  `,
      }).set('Authorization', await as(OWNER));
      expect(res.status).toBe(201);
      expect(res.body.reason).toHaveLength(1000);
    });

    it.each([
      ['someone else’s order', OTHER, undefined],
      ['an unknown order', OWNER, '999'],
    ])('answers 404 to %s', async (_case, who, id) => {
      const res = await askReturn(undefined, id ?? orderId).set(
        'Authorization',
        await as(who),
      );
      expect(res.status).toBe(404);
    });

    it('answers 409 with the reason when the item is not delivered', async () => {
      db.tables.deliveries[0].status = 'in_transit';
      const res = await askReturn().set('Authorization', await as(OWNER));
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        'Ball has not been delivered yet, so it cannot be returned.',
      );
    });

    it('answers 409 "cancelled" to a cancelled order and creates nothing', async () => {
      db.tables.orders[0].status = 'cancelled';
      for (const delivery of db.tables.deliveries)
        delivery.status = 'cancelled';
      const res = await askReturn().set('Authorization', await as(OWNER));
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        'This order was cancelled, so it cannot be returned.',
      );
      expect(db.tables.returnRequests).toEqual([]);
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
      'answers 409 and creates nothing when the payment is %s',
      async (_payment, breakPayment) => {
        breakPayment();
        const res = await askReturn().set('Authorization', await as(OWNER));
        expect(res.status).toBe(409);
        expect(res.body.message).toBe(
          'This order has no successful payment, so it cannot be returned for a refund.',
        );
        expect(db.tables.returnRequests).toEqual([]);
        expect(db.tables.returnItems).toEqual([]);
      },
    );

    it('answers 409 when more units are asked than are left', async () => {
      const res = await askReturn({
        items: [{ orderItemId: capId.toString(), quantity: 2 }],
        reason: 'x',
      }).set('Authorization', await as(OWNER));
      expect(res.status).toBe(409);
      expect(res.body.message).toBe('You can return at most 1 more of Cap.');
    });
  });

  describe('GET /api/me/returns', () => {
    it('answers 401 without a token', async () => {
      expect((await server().get('/api/me/returns')).status).toBe(401);
    });

    it.each(['product-manager', SALES, 'support-agent'])(
      'answers 403 to the %s',
      async (who) => {
        const res = await server()
          .get('/api/me/returns')
          .set('Authorization', await as(who));
        expect(res.status).toBe(403);
      },
    );

    it('answers 200 with only the customer’s own requests and no-store', async () => {
      await askReturn().set('Authorization', await as(OWNER));

      const mine = await server()
        .get('/api/me/returns')
        .set('Authorization', await as(OWNER));
      expect(mine.status).toBe(200);
      expect(mine.headers['cache-control']).toBe('private, no-store');
      expect(mine.body).toHaveLength(1);
      expect(mine.body[0]).toMatchObject({ status: 'requested' });

      const theirs = await server()
        .get('/api/me/returns')
        .set('Authorization', await as(OTHER));
      expect(theirs.body).toEqual([]);
    });
  });

  describe('sales manager routes', () => {
    /** A request for one ball, made through the customer route. */
    async function requested(): Promise<string> {
      const res = await askReturn().set('Authorization', await as(OWNER));
      expect(res.status).toBe(201);
      return res.body.id as string;
    }

    const staff = (method: 'get' | 'post', path: string) =>
      server()[method](`/api/staff/returns${path}`);

    const routes = [
      ['get', '', undefined],
      ['post', '/{id}/received', undefined],
      ['post', '/{id}/approve', undefined],
      ['post', '/{id}/reject', { reason: 'Used' }],
    ] as const;

    describe.each(routes)('%s /api/staff/returns%s', (method, path, body) => {
      it('answers 401 without a token', async () => {
        const id = await requested();
        const res = await staff(method, path.replace('{id}', id)).send(body);
        expect(res.status).toBe(401);
      });

      it.each([OWNER, 'product-manager', 'support-agent'])(
        'answers 403 to %s',
        async (who) => {
          const id = await requested();
          const res = await staff(method, path.replace('{id}', id))
            .set('Authorization', await as(who))
            .send(body);
          expect(res.status).toBe(403);
          expect(db.tables.returnRequests[0].status).toBe('requested');
        },
      );

      it('answers 200 to the sales manager', async () => {
        const id = await requested();
        if (path.includes('approve')) {
          await staff('post', `/${id}/received`).set(
            'Authorization',
            await as(SALES),
          );
        }
        const res = await staff(method, path.replace('{id}', id))
          .set('Authorization', await as(SALES))
          .send(body);
        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('private, no-store');
      });

      if (path !== '') {
        it('answers 404 to an unknown request and 400 to an id that is not a number', async () => {
          const auth = await as(SALES);
          expect(
            (
              await staff(method, path.replace('{id}', '999'))
                .set('Authorization', auth)
                .send(body)
            ).status,
          ).toBe(404);
          expect(
            (
              await staff(method, path.replace('{id}', 'abc'))
                .set('Authorization', auth)
                .send(body)
            ).status,
          ).toBe(400);
        });
      }
    });

    it('lists the requests with the customer and filters by status', async () => {
      const id = await requested();
      const auth = await as(SALES);

      const all = await staff('get', '').set('Authorization', auth);
      expect(all.body).toEqual([
        expect.objectContaining({
          id,
          status: 'requested',
          customer: {
            id: OWNER,
            name: 'Ada Owner',
            email: 'owner@example.invalid',
          },
          daysSincePurchase: 0,
          emailSentAt: null,
        }),
      ]);
      const received = await staff('get', '?status=received').set(
        'Authorization',
        auth,
      );
      expect(received.body).toEqual([]);
      const wrong = await staff('get', '?status=approved').set(
        'Authorization',
        auth,
      );
      expect(wrong.status).toBe(400);
    });

    it('answers 409 to an approval before the product is received, and to a second approval', async () => {
      const id = await requested();
      const auth = await as(SALES);

      const early = await staff('post', `/${id}/approve`).set(
        'Authorization',
        auth,
      );
      expect(early.status).toBe(409);
      expect(early.body.message).toContain('Mark the return as received');

      await staff('post', `/${id}/received`).set('Authorization', auth);
      const approved = await staff('post', `/${id}/approve`).set(
        'Authorization',
        auth,
      );
      expect(approved.status).toBe(200);
      expect(approved.body).toMatchObject({
        status: 'refunded',
        refundAmount: 21.6,
        resolvedBy: 'Sam Sales',
      });
      // One ball is back on the shelf.
      expect(
        db.tables.products.find(({ id: p }) => p === 7n)?.stockQuantity,
      ).toBe(6);

      const again = await staff('post', `/${id}/approve`).set(
        'Authorization',
        auth,
      );
      expect(again.status).toBe(409);
      expect(db.tables.refunds).toHaveLength(1);
      await vi.waitFor(() =>
        expect(db.tables.refunds[0].notifiedAt).toBeInstanceOf(Date),
      );
      expect(sendMail).toHaveBeenCalledTimes(1);
      const [message] = sendMail.mock.calls[0];
      expect(message.to).toEqual({
        name: 'Ada Owner',
        address: 'owner@example.invalid',
      });
      expect(message.subject).toMatch(
        /^Your refund for return RET-[0-9A-F]+ has been approved$/,
      );
      expect(message.text).toContain('Ball × 1: $20.00');
      expect(message.text).toContain('Tax: $1.60');
      expect(message.text).toContain('Total: $21.60');
      expect(message.html).toContain('$21.60');
    });

    it('answers 409 to an approval while part of the order is on its way, then approves once it is delivered', async () => {
      // The ball is delivered, the cap is still processing, so the order is still processing.
      db.tables.orders[0].status = 'processing';
      db.tables.deliveries[1].status = 'processing';
      const auth = await as(SALES);

      const id = await requested();
      const received = await staff('post', `/${id}/received`).set(
        'Authorization',
        auth,
      );
      expect(received.status).toBe(200);
      expect(received.body).toMatchObject({
        status: 'received',
        orderStatus: 'processing',
      });

      const before = structuredClone(db.tables);
      const early = await staff('post', `/${id}/approve`).set(
        'Authorization',
        auth,
      );
      expect(early.status).toBe(409);
      expect(early.body.message).toBe(
        `Order RLY-TEST${orderId} is not fully delivered yet. Approve this refund once the whole order is delivered.`,
      );
      expect(db.tables).toEqual(before);

      db.tables.orders[0].status = 'delivered';
      db.tables.deliveries[1].status = 'delivered';
      const approved = await staff('post', `/${id}/approve`).set(
        'Authorization',
        auth,
      );
      expect(approved.status).toBe(200);
      expect(approved.body).toMatchObject({
        status: 'refunded',
        orderStatus: 'delivered',
      });
      const again = await staff('post', `/${id}/approve`).set(
        'Authorization',
        auth,
      );
      expect(again.status).toBe(409);
      expect(again.body.message).toBe('This refund was already approved.');
      expect(db.tables.refunds).toHaveLength(1);
    });

    it.each([
      [{}, 'reason must be 1 to 1000 characters.'],
      [{ reason: '  ' }, 'reason must be 1 to 1000 characters.'],
      [{ reason: 'Used\u0000' }, 'reason must not contain null bytes'],
      [{ reason: 'Used', refund: 0 }, 'property refund should not exist'],
    ])('answers 400 to the rejection %o', async (body, message) => {
      const id = await requested();
      const res = await staff('post', `/${id}/reject`)
        .set('Authorization', await as(SALES))
        .send(body);
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body.message)).toContain(message);
      expect(db.tables.returnRequests[0].status).toBe('requested');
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
      'answers 409 to receive and approve once the payment is %s, and still allows reject',
      async (_payment, breakPayment) => {
        const auth = await as(SALES);
        const requestedId = await requested();
        const receivedId = await requested();
        await staff('post', `/${receivedId}/received`)
          .set('Authorization', auth)
          .expect(200);
        breakPayment();
        const before = structuredClone(db.tables);
        const noPayment =
          'This order has no successful payment, so it cannot be refunded.';

        const receive = await staff('post', `/${requestedId}/received`).set(
          'Authorization',
          auth,
        );
        expect(receive.status).toBe(409);
        expect(receive.body.message).toBe(noPayment);
        const approve = await staff('post', `/${receivedId}/approve`).set(
          'Authorization',
          auth,
        );
        expect(approve.status).toBe(409);
        expect(approve.body.message).toBe(noPayment);
        expect(db.tables).toEqual(before);
        expect(sendMail).not.toHaveBeenCalled();

        const reject = await staff('post', `/${receivedId}/reject`)
          .set('Authorization', auth)
          .send({ reason: 'No payment was taken.' });
        expect(reject.status).toBe(200);
        expect(reject.body.status).toBe('rejected');
        expect(db.tables.refunds).toEqual([]);
      },
    );

    it.each([
      [
        'smaller than the refund',
        () => {
          db.tables.payments[0].amount = '5.00';
        },
        'This refund would give back more than was paid for this order, so it cannot be approved. Check its payment first.',
      ],
      [
        'taken twice',
        () => {
          const [paid] = db.tables.payments;
          db.tables.payments.push({ ...paid, id: paid.id + 100n });
        },
        'This order has more than one successful payment, so it cannot be refunded here. Check its payments first.',
      ],
    ])(
      'answers 409 to approve when the payment was %s, and still allows reject',
      async (_case, changePayments, message) => {
        const auth = await as(SALES);
        const id = await requested();
        await staff('post', `/${id}/received`)
          .set('Authorization', auth)
          .expect(200);
        changePayments();
        const before = structuredClone(db.tables);

        const approve = await staff('post', `/${id}/approve`).set(
          'Authorization',
          auth,
        );
        expect(approve.status).toBe(409);
        expect(approve.body.message).toBe(message);
        expect(db.tables).toEqual(before);
        expect(sendMail).not.toHaveBeenCalled();

        const reject = await staff('post', `/${id}/reject`)
          .set('Authorization', auth)
          .send({ reason: 'The payment has to be checked.' });
        expect(reject.status).toBe(200);
        expect(db.tables.refunds).toEqual([]);
      },
    );

    it('rejects with a reason the customer then sees, and emails it once', async () => {
      const id = await requested();
      const res = await staff('post', `/${id}/reject`)
        .set('Authorization', await as(SALES))
        .send({ reason: '  The ball was used.  ' });
      expect(res.status).toBe(200);
      expect(res.body.rejectionReason).toBe('The ball was used.');

      const mine = await server()
        .get('/api/me/returns')
        .set('Authorization', await as(OWNER));
      expect(mine.body[0]).toMatchObject({
        status: 'rejected',
        rejectionReason: 'The ball was used.',
      });
      await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
      expect(sendMail.mock.calls[0][0].subject).toMatch(
        /^Update on your return request RET-[0-9A-F]+$/,
      );
      expect(sendMail.mock.calls[0][0].text).toContain(
        'REASON\nThe ball was used.',
      );

      const again = await staff('post', `/${id}/reject`)
        .set('Authorization', await as(SALES))
        .send({ reason: 'Again' });
      expect(again.status).toBe(409);
    });

    it('keeps the approval when the email fails, and shows it as not sent', async () => {
      const id = await requested();
      const auth = await as(SALES);
      await staff('post', `/${id}/received`).set('Authorization', auth);
      sendMail.mockRejectedValueOnce(new Error('SMTP down'));

      const res = await staff('post', `/${id}/approve`).set(
        'Authorization',
        auth,
      );

      expect(res.status).toBe(200);
      await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
      expect(db.tables.returnRequests[0].status).toBe('refunded');
      expect(db.tables.refunds).toHaveLength(1);
      expect(db.tables.refunds[0].notifiedAt).toBeNull();
      expect(
        db.tables.products.find(({ id: p }) => p === 7n)?.stockQuantity,
      ).toBe(6);
      const listed = await staff('get', '').set('Authorization', auth);
      expect(listed.body[0]).toMatchObject({
        status: 'refunded',
        emailSentAt: null,
      });
    });

    it('keeps the rejection when the email fails; a sent one shows its time', async () => {
      const auth = await as(SALES);
      const failed = await requested();
      sendMail.mockRejectedValueOnce(new Error('SMTP down'));
      expect(
        (
          await staff('post', `/${failed}/reject`)
            .set('Authorization', auth)
            .send({ reason: 'Used' })
        ).status,
      ).toBe(200);
      await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
      expect(db.tables.notifications.at(-1)?.emailedAt).toBeNull();

      const sent = await requested();
      await staff('post', `/${sent}/reject`)
        .set('Authorization', auth)
        .send({ reason: 'Worn' });
      await vi.waitFor(() =>
        expect(db.tables.notifications.at(-1)?.emailedAt).toBeInstanceOf(Date),
      );

      const listed = await staff('get', '?status=rejected').set(
        'Authorization',
        auth,
      );
      const byId = Object.fromEntries(
        (listed.body as Array<{ id: string; emailSentAt: string | null }>).map(
          (row) => [row.id, row.emailSentAt],
        ),
      );
      expect(byId[failed]).toBeNull();
      expect(byId[sent]).toEqual(expect.any(String));
    });
  });
});
