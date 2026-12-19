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
});
