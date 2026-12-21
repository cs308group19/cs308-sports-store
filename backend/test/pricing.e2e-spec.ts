import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { createTestJwt } from './helpers/jwt.js';
import { makeProfile } from './helpers/profile.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { JWKS } from '../src/auth/jwks.js';
import { UserRole } from '../src/auth/roles.js';
import { MAIL_TRANSPORT } from '../src/mail/mail.transport.js';
import type { WishlistDiscountEmail } from '../src/pricing/wishlist-discount.mailer.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SupabaseAdminService } from '../src/supabase/supabase-admin.service.js';

/**
 * SCRUM-38. The sales manager's prices and discounts through the real guards, validation and
 * routing, with an in-memory product table. The wishlist notices come from a database trigger,
 * which backend/test/database.integration.mjs covers on a real PostgreSQL.
 */
describe('Pricing (e2e)', () => {
  let app: INestApplication;
  let sign: Awaited<ReturnType<typeof createTestJwt>>['sign'];
  const SALES = 'sales-manager';
  const roles = new Map([
    ['customer', UserRole.customer],
    ['product-manager', UserRole.product_manager],
    ['support-agent', UserRole.support_agent],
    [SALES, UserRole.sales_manager],
  ]);

  interface Row {
    id: bigint;
    name: string;
    model: string;
    stockQuantity: number;
    isActive: boolean;
    price: string;
    discountRate: string;
    cost: string | null;
    category: { name: string };
  }
  const start = (): Row[] => [
    {
      id: 1n,
      name: 'Trail Shoe',
      model: 'TS-1',
      stockQuantity: 4,
      isActive: true,
      price: '19.99',
      discountRate: '0.00',
      cost: '9.00',
      category: { name: 'Running' },
    },
    {
      id: 2n,
      name: 'Archived Ball',
      model: 'AB-2',
      stockQuantity: 0,
      isActive: false,
      price: '30.00',
      discountRate: '10.00',
      cost: null,
      category: { name: 'Football' },
    },
  ];
  let rows = start();

  const inIds = (where?: { id: { in: bigint[] } }) =>
    where ? rows.filter((row) => where.id.in.includes(row.id)) : [...rows];
  const product = {
    findMany: vi.fn(({ where }: { where?: { id: { in: bigint[] } } }) =>
      Promise.resolve(
        inIds(where).sort(
          (a, b) => a.name.localeCompare(b.name) || Number(a.id - b.id),
        ),
      ),
    ),
    updateMany: vi.fn(
      ({
        where,
        data,
      }: {
        where: { id: { in: bigint[] } };
        data: Partial<Row>;
      }) => {
        const hit = inIds(where);
        for (const row of hit) Object.assign(row, data);
        return Promise.resolve({ count: hit.length });
      },
    ),
  };
  const capturedNotices = vi.fn(
    async (): Promise<WishlistDiscountEmail[]> => [],
  );
  const queryRaw = vi.fn(
    async (
      strings: TemplateStringsArray,
      ...values: unknown[]
    ): Promise<unknown[]> => {
      if (strings.join('?').includes('FOR NO KEY UPDATE')) {
        const joined = values[0] as { values?: bigint[] } | undefined;
        return inIds({ id: { in: joined?.values ?? [] } })
          .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
          .map(({ id }) => ({ id }));
      }
      return capturedNotices();
    },
  );
  const markEmailed = vi.fn(async () => ({ count: 1 }));
  const sendMail = vi.fn();
  let inTransaction = false;
  const prisma = {
    product,
    notification: { updateMany: markEmailed },
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => {
      const before = rows.map((row) => ({ ...row }));
      inTransaction = true;
      try {
        return await run({ product, $queryRaw: queryRaw });
      } catch (error) {
        rows = before;
        throw error;
      } finally {
        inTransaction = false;
      }
    },
    profile: {
      findUnique: vi.fn(({ where }: { where: { id: string } }) => {
        const role = roles.get(where.id);
        return Promise.resolve(
          role ? makeProfile({ id: where.id, role }) : null,
        );
      }),
    },
    onModuleInit: () => undefined,
    onModuleDestroy: () => undefined,
  };

  beforeAll(async () => {
    const jwt = await createTestJwt();
    sign = jwt.sign;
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

  beforeEach(() => {
    rows = start();
    capturedNotices.mockClear();
    markEmailed.mockClear();
    sendMail.mockReset();
  });

  const server = () => request(app.getHttpServer());
  const as = async (sub: string) => `Bearer ${await sign({ sub })}`;

  const routes = [
    ['get', '/api/staff/pricing', undefined],
    ['patch', '/api/staff/pricing/1', { price: 25 }],
    [
      'post',
      '/api/staff/pricing/discount',
      { productIds: ['1'], discountRate: 10 },
    ],
  ] as const;

  describe.each(routes)('%s %s', (method, path, body) => {
    it('answers 401 without a token', async () => {
      const res = await server()[method](path).send(body);
      expect(res.status).toBe(401);
    });

    it.each(['customer', 'product-manager', 'support-agent'])(
      'answers 403 to the %s',
      async (who) => {
        const res = await server()
          [method](path)
          .set('Authorization', await as(who))
          .send(body);
        expect(res.status).toBe(403);
        expect(rows).toEqual(start());
      },
    );

    it('answers 200 to the sales manager', async () => {
      const res = await server()
        [method](path)
        .set('Authorization', await as(SALES))
        .send(body);
      expect(res.status).toBe(200);
    });
  });

  it('lists active and inactive products by name with the sale price and cost', async () => {
    const res = await server()
      .get('/api/staff/pricing')
      .set('Authorization', await as(SALES));

    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual([
      {
        id: '2',
        name: 'Archived Ball',
        model: 'AB-2',
        category: 'Football',
        stock: 0,
        isActive: false,
        price: 30,
        discountRate: 10,
        salePrice: 27,
        cost: null,
      },
      {
        id: '1',
        name: 'Trail Shoe',
        model: 'TS-1',
        category: 'Running',
        stock: 4,
        isActive: true,
        price: 19.99,
        discountRate: 0,
        salePrice: 19.99,
        cost: 9,
      },
    ]);
  });

  it('updates a price and a discount and returns the row', async () => {
    const res = await server()
      .patch('/api/staff/pricing/1')
      .set('Authorization', await as(SALES))
      .send({ discountRate: 50 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: '1',
      discountRate: 50,
      salePrice: 10,
    });
  });

  it('returns the committed discount while its new wishlist email is still pending', async () => {
    const email = 'owner@example.invalid';
    let accept!: (result: { accepted: string[] }) => void;
    const accepted = new Promise<{ accepted: string[] }>((resolve) => {
      accept = resolve;
    });
    capturedNotices.mockResolvedValueOnce([
      {
        id: 7n,
        email,
        title: 'Trail Shoe',
        body: 'Discounted price when sent: $10.00',
      },
    ]);
    sendMail.mockImplementationOnce(async () => {
      expect(inTransaction).toBe(false);
      return accepted;
    });
    const auth = await as(SALES);
    const update = () =>
      server()
        .patch('/api/staff/pricing/1')
        .set('Authorization', auth)
        .send({ discountRate: 50 })
        .timeout({ deadline: 2_000 })
        .expect(200);

    try {
      expect((await update()).body.salePrice).toBe(10);
      expect(sendMail).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          to: { name: '', address: email },
          subject: 'RALLY wishlist discount',
          text: 'Trail Shoe\n\nDiscounted price when sent: $10.00',
        }),
      );
      expect(markEmailed).not.toHaveBeenCalled();
      expect((await update()).body.salePrice).toBe(10);
      expect(sendMail).toHaveBeenCalledTimes(1);
    } finally {
      accept({ accepted: [email] });
    }
    await vi.waitFor(() =>
      expect(markEmailed).toHaveBeenCalledExactlyOnceWith({
        where: { id: 7n, emailedAt: null },
        data: { emailedAt: expect.any(Date) },
      }),
    );
  });

  it('gives several products a discount, counting a repeated id once', async () => {
    const res = await server()
      .post('/api/staff/pricing/discount')
      .set('Authorization', await as(SALES))
      .send({ productIds: ['1', '2', '1'], discountRate: 0 });

    expect(res.status).toBe(200);
    expect(
      res.body.map(({ id, salePrice }: { id: string; salePrice: number }) => [
        id,
        salePrice,
      ]),
    ).toEqual([
      ['2', 30],
      ['1', 19.99],
    ]);
  });

  it.each([
    [{ price: 0 }, 'price must be a number from 0.01 to 1,000,000'],
    [{ price: 10.555 }, 'with at most 2 decimals'],
    [{ discountRate: 100 }, 'discountRate must be a number from 0 to 99'],
    [{ price: 10, cost: 2 }, 'property cost should not exist'],
    [{}, 'Send a price, a discount rate or both.'],
  ])('answers 400 to the change %o', async (body, message) => {
    const res = await server()
      .patch('/api/staff/pricing/1')
      .set('Authorization', await as(SALES))
      .send(body);

    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.message)).toContain(message);
    expect(rows).toEqual(start());
  });

  it.each([
    [{ productIds: ['1'], discountRate: 100 }, 'discountRate must be'],
    [{ productIds: ['abc'], discountRate: 10 }, 'Invalid product id.'],
    [{ productIds: [], discountRate: 10 }, 'Select at least one product.'],
    [
      { productIds: ['1'], discountRate: 10, price: 5 },
      'property price should not exist',
    ],
  ])('answers 400 to the discount %o', async (body, message) => {
    const res = await server()
      .post('/api/staff/pricing/discount')
      .set('Authorization', await as(SALES))
      .send(body);

    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.message)).toContain(message);
  });

  it('answers 400 to an id that is not a number', async () => {
    const res = await server()
      .patch('/api/staff/pricing/abc')
      .set('Authorization', await as(SALES))
      .send({ price: 10 });
    expect(res.status).toBe(400);
  });

  it('answers 404 to an unknown product', async () => {
    const res = await server()
      .patch('/api/staff/pricing/999')
      .set('Authorization', await as(SALES))
      .send({ price: 10 });
    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Product not found.');
  });

  it('changes nothing when one product of a discount is unknown', async () => {
    const res = await server()
      .post('/api/staff/pricing/discount')
      .set('Authorization', await as(SALES))
      .send({ productIds: ['1', '999'], discountRate: 25 });

    expect(res.status).toBe(404);
    expect(rows).toEqual(start());
    expect(capturedNotices).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });
});
