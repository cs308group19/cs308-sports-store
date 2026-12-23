import { createSupportApp } from './helpers/support-app.js';

// Set before AppModule reads the configuration, so a developer's .env cannot change the hours.
vi.hoisted(() => {
  Object.assign(process.env, {
    SUPPORT_SCHEDULE: '1-5 09:00-18:00',
    SUPPORT_TIMEZONE: 'Europe/Istanbul',
  });
});

type App = Awaited<ReturnType<typeof createSupportApp>>;

const date = (day: number) => new Date(Date.UTC(2026, 10, day, 12));

const product = (id: number, name: string, extra: object = {}) => ({
  id: BigInt(id),
  name,
  model: `M-${id}`,
  price: 100,
  discountRate: 0,
  imageUrl: null,
  stockQuantity: 4,
  isActive: true,
  ...extra,
});

/** An order row as Prisma would return it, with what the panel must not show. */
const order = (userId: string, n: number, status = 'delivered') => ({
  userId,
  id: BigInt(n),
  orderNumber: `RLY-${n}`,
  status,
  totalAmount: 100 + n,
  createdAt: date(n),
  deliveryAddress: '1 Secret Street',
  invoice: { id: BigInt(900 + n) },
  deliveries: [],
  items: [
    {
      id: BigInt(n * 10),
      productId: 1n,
      productName: 'Pro Racket',
      productModel: 'M-1',
      productImageUrl: null,
      quantity: 2,
      unitListPrice: 50,
      discountRate: 0,
      unitPricePaid: 50,
      lineTotal: 100,
      product: {
        imageUrl: null,
        reviews: [
          { rating: 1, comment: 'private words', commentStatus: 'pending' },
        ],
      },
      deliveries: [],
    },
  ],
});

/**
 * SCRUM-50. The customer details route through the real guards, routing and services, against an
 * in-memory database.
 */
describe('Support customer details (e2e)', () => {
  let t: App;
  const sam = { user: 'agent-sam' };
  /** The filters each query was sent with. */
  let asked: { table: string; where: any; take?: number }[];

  beforeEach(async () => {
    t = await createSupportApp();
    asked = [];
    const jamie = t.db.data.profiles.find((row) => row.id === 'customer-a')!;
    Object.assign(jamie, {
      createdAt: date(2),
      homeAddress: '1 Secret Street',
      taxIdEncrypted: 'secret-tax-id',
    });

    const carts: Record<string, object> = {
      'customer-a': {
        items: [
          {
            quantity: 3,
            product: product(1, 'Pro Racket', { discountRate: 10 }),
          },
          { quantity: 1, product: product(2, 'Gone', { isActive: false }) },
        ],
      },
      'customer-b': { items: [{ quantity: 9, product: product(3, 'Blair') }] },
    };
    const orders = [
      ...[1, 2, 3, 4, 5, 6].map((n) => order('customer-a', n)),
      order('customer-a', 7, 'in_transit'),
      order('customer-b', 8),
    ];
    const wishlist = [
      {
        userId: 'customer-a',
        product: product(4, 'Wanted Shoes', {
          price: 80,
          discountRate: 25,
          stockQuantity: 0,
        }),
      },
      { userId: 'customer-b', product: product(5, 'Blair Wants') },
    ];

    Object.assign(t.db.client, {
      cart: {
        findUnique: async ({ where }: any) => {
          asked.push({ table: 'cart', where });
          return carts[where.userId] ?? null;
        },
      },
      order: {
        findMany: async ({ where, take }: any) => {
          asked.push({ table: 'order', where, take });
          return orders
            .filter((row) => row.userId === where.userId)
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .slice(0, take);
        },
      },
      wishlistItem: {
        findMany: async ({ where }: any) => {
          asked.push({ table: 'wishlist', where });
          return wishlist.filter((row) => row.userId === where.userId);
        },
      },
    });
  });

  afterEach(async () => {
    await t.close();
  });

  const details = (id: number | string, who: object = sam) =>
    t.call('get', `staff/support/conversations/${id}/customer`, who);

  it('shows the account behind a request: cart, five orders and wishlist', async () => {
    const id = await t.customerRequest();

    const res = await details(id);

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual({
      name: 'Jamie Rivera',
      email: 'customer-a@example.com',
      memberSince: '2026-11-02T12:00:00.000Z',
      cart: {
        items: [
          {
            productId: '1',
            name: 'Pro Racket',
            quantity: 3,
            price: 90,
            lineTotal: 270,
          },
        ],
        total: 270,
      },
      orders: [7, 6, 5, 4, 3].map((n) => ({
        id: n,
        orderNumber: `RLY-${n}`,
        placedAt: date(n).toISOString(),
        status: n === 7 ? 'in_transit' : 'delivered',
        total: 100 + n,
        items: [{ name: 'Pro Racket', quantity: 2 }],
      })),
      wishlist: [
        { productId: 4, name: 'Wanted Shoes', price: 60, inStock: false },
      ],
    });
    // Only this customer's rows were asked for.
    expect(asked).toEqual(
      expect.arrayContaining([
        { table: 'cart', where: { userId: 'customer-a' } },
        { table: 'order', where: { userId: 'customer-a' }, take: 5 },
        {
          table: 'wishlist',
          where: { userId: 'customer-a', product: { isActive: true } },
        },
      ]),
    );
    expect(asked).toHaveLength(3);
  });

  it('has no addresses, tax ids, invoices or reviews', async () => {
    const id = await t.customerRequest();

    const text = JSON.stringify((await details(id)).body);

    expect(text).not.toMatch(
      /secret|address|tax|invoice|card|payment|review|private words/i,
    );
  });

  it('answers for an empty account', async () => {
    t.db.addProfile('customer-c', 'customer', 'New Person');
    t.db.data.profiles.at(-1)!.createdAt = date(30);
    const id = await t.customerRequest('customer-c');

    const res = await details(id);

    expect(res.body).toMatchObject({
      cart: { items: [], total: 0 },
      orders: [],
      wishlist: [],
    });
  });

  it('answers for any request an agent can see, whatever its status or agent', async () => {
    const id = await t.customerRequest();
    await t.claim(id, 'agent-kim');
    expect((await details(id)).status).toBe(200);
    await t.call('post', `support/conversations/${id}/close`, {
      user: 'customer-a',
    });
    expect((await details(id)).status).toBe(200);
  });

  it('answers 404 for a guest request, and reads no account', async () => {
    const guest = await t.guestRequest('hello', {
      email: 'customer-a@example.com',
    });

    const res = await details(guest.id);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(
      'This request is not from a signed-in customer.',
    );
    expect(asked).toEqual([]);
  });

  it('answers 404 for a request that does not exist', async () => {
    expect((await details(999)).status).toBe(404);
    expect(asked).toEqual([]);
  });

  it('has no way in by customer id', async () => {
    await t.customerRequest();

    expect((await details('customer-a')).status).toBe(400);
    expect(
      (await t.call('get', 'staff/support/customers/customer-a', sam)).status,
    ).toBe(404);
    expect(asked).toEqual([]);
  });

  it('is only for support agents, even for the customer themselves', async () => {
    const id = await t.customerRequest();
    const { token } = await t.guestRequest();

    for (const user of ['customer-a', 'customer-b', 'product', 'sales']) {
      const res = await details(id, { user });
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain('Racket');
    }
    expect((await details(id, {})).status).toBe(401);
    expect((await details(id, { token })).status).toBe(401);
    expect(asked).toEqual([]);
  });
});
