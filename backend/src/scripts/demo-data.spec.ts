import { describe, expect, it, vi } from 'vitest';
import {
  assertLocalDatabase,
  DEMO_ORDERS,
  HISTORY_CUSTOMER,
  reviewedCartOf,
  seedDemoData,
  SOLD_OUT_MODEL,
  type DemoDataTools,
} from './demo-data.js';
import { DEMO_ACCOUNTS } from './demo-accounts.js';

describe('assertLocalDatabase', () => {
  it.each([
    'postgresql://u:p@127.0.0.1:55470/postgres',
    'postgresql://u:p@localhost:5432/postgres',
    'postgresql://u:p@[::1]:5432/postgres',
  ])('accepts %s', (url) => {
    expect(() => assertLocalDatabase(url)).not.toThrow();
  });

  it.each([
    undefined,
    '',
    'not a url',
    'postgresql://postgres.abcd:p@aws-0-eu-central-1.pooler.supabase.com:6543/postgres',
    'postgresql://postgres:p@db.abcd.supabase.co:5432/postgres',
    'postgresql://u:p@localhost.example.com:5432/postgres',
  ])('refuses %s', (url) => {
    expect(() => assertLocalDatabase(url)).toThrow(/this machine/);
  });
});

describe('reviewedCartOf', () => {
  it('adds delivery and tax to the cart total, in cents', () => {
    const cart = reviewedCartOf({
      items: [{ productId: '7', quantity: 2, lineTotal: 20 }],
    });
    // 20.00 + 8.00 delivery (under 75) + 1.60 tax
    expect(cart).toEqual({
      items: [{ productId: '7', quantity: 2, lineTotalCents: 2000 }],
      totalCents: 2960,
    });
  });

  it('charges no delivery from 75 on', () => {
    expect(
      reviewedCartOf({
        items: [{ productId: '1', quantity: 1, lineTotal: 100 }],
      }).totalCents,
    ).toBe(10800);
  });
});

describe('the demo data', () => {
  it('has a customer apart from the one account per role', () => {
    expect(DEMO_ACCOUNTS.map((a) => a.email)).not.toContain(
      HISTORY_CUSTOMER.email,
    );
  });

  it('covers every delivery status and has one comment waiting', () => {
    expect(DEMO_ORDERS.map((order) => order.status)).toEqual([
      'processing',
      'in_transit',
      'delivered',
    ]);
    const reviews = DEMO_ORDERS.flatMap((order) => order.reviews ?? []);
    expect(reviews.filter((review) => !review.approved)).toHaveLength(1);
    expect(
      reviews.every((review) => review.rating >= 1 && review.rating <= 5),
    ).toBe(true);
  });
});

function tools(existingOrders: number) {
  let order = 100;
  const placed: string[][] = [];
  let basket: string[] = [];
  const fake = {
    prisma: {
      product: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirst: vi.fn(({ where }: { where: { model: string } }) =>
          Promise.resolve({ id: BigInt(where.model.length) }),
        ),
      },
      order: {
        count: vi.fn().mockResolvedValue(existingOrders),
        update: vi.fn().mockResolvedValue({}),
      },
      profile: {
        findUnique: vi.fn().mockResolvedValue({ id: 'manager-1' }),
      },
      delivery: {
        findMany: vi.fn().mockResolvedValue([{ id: 1n }, { id: 2n }]),
      },
      orderItem: {
        findMany: vi.fn().mockResolvedValue([
          { id: 11n, productId: 21n },
          { id: 12n, productId: 22n },
        ]),
      },
      review: {
        findUnique: vi.fn().mockResolvedValue({ id: 50n }),
      },
    },
    carts: {
      addItem: vi.fn((_owner: string, id: string) => {
        basket.push(id);
        return Promise.resolve([]);
      }),
    },
    cartView: {
      view: vi.fn(() =>
        Promise.resolve({
          items: basket.map((productId) => ({
            productId,
            quantity: 1,
            lineTotal: 50,
          })),
        }),
      ),
    },
    checkout: {
      placeOrder: vi.fn(() => {
        placed.push(basket);
        basket = [];
        return Promise.resolve({
          orderId: String(++order),
          orderNumber: 'RLY-X',
          invoiceId: '1',
        });
      }),
    },
    deliveries: { updateStatus: vi.fn().mockResolvedValue({}) },
    reviews: {
      submit: vi.fn().mockResolvedValue({}),
      moderate: vi.fn().mockResolvedValue({}),
    },
  };
  return { fake, placed, tools: fake as unknown as DemoDataTools };
}

describe('seedDemoData', () => {
  it('places one order for each demo order and moves its deliveries', async () => {
    const { fake, tools: t } = tools(0);
    const result = await seedDemoData(t, 'customer-1');

    expect(result).toEqual({
      ordersCreated: 3,
      ordersAlreadyThere: false,
      soldOut: SOLD_OUT_MODEL,
    });
    expect(fake.checkout.placeOrder).toHaveBeenCalledTimes(3);
    // processing: no step; in transit: 2 deliveries x 1 step; delivered: 2 x 2 steps.
    expect(fake.deliveries.updateStatus).toHaveBeenCalledTimes(0 + 2 + 4);
    expect(fake.deliveries.updateStatus.mock.calls.at(-1)?.[1]).toBe(
      'delivered',
    );
  });

  it('approves one comment and leaves one waiting', async () => {
    const { fake, tools: t } = tools(0);
    await seedDemoData(t, 'customer-1');

    expect(fake.reviews.submit).toHaveBeenCalledTimes(2);
    expect(fake.prisma.review.findUnique).toHaveBeenCalledWith({
      where: {
        userId_productId: { userId: 'customer-1', productId: 21n },
      },
      select: { id: true },
    });
    expect(fake.reviews.moderate).toHaveBeenCalledTimes(1);
    expect(fake.reviews.moderate).toHaveBeenCalledWith(
      50n,
      'manager-1',
      'approved',
    );
  });

  it('keeps the sold-out product at stock 0 every time', async () => {
    const { fake, tools: t } = tools(0);
    await seedDemoData(t, 'customer-1');
    expect(fake.prisma.product.updateMany).toHaveBeenCalledWith({
      where: { model: SOLD_OUT_MODEL },
      data: { stockQuantity: 0 },
    });
  });

  it('adds nothing the second time', async () => {
    const { fake, tools: t } = tools(3);
    const result = await seedDemoData(t, 'customer-1');

    expect(result.ordersAlreadyThere).toBe(true);
    expect(result.ordersCreated).toBe(0);
    expect(fake.checkout.placeOrder).not.toHaveBeenCalled();
    expect(fake.reviews.submit).not.toHaveBeenCalled();
    expect(fake.prisma.product.updateMany).toHaveBeenCalledTimes(1);
  });

  it('says what to run first when the catalogue is missing', async () => {
    const { fake, tools: t } = tools(0);
    fake.prisma.product.updateMany.mockResolvedValue({ count: 0 });
    await expect(seedDemoData(t, 'customer-1')).rejects.toThrow(
      /seed:catalogue/,
    );
  });

  it('says what to run first when the accounts are missing', async () => {
    const { fake, tools: t } = tools(0);
    fake.prisma.profile.findUnique.mockResolvedValue(null);
    await expect(seedDemoData(t, 'customer-1')).rejects.toThrow(/seed:demo/);
  });
});
