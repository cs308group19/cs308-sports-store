import { describe, expect, it, vi } from 'vitest';
import {
  assertLocalDatabase,
  DEMO_ORDERS,
  DEMO_SALES,
  HISTORY_CUSTOMER,
  LOW_STOCK_MODEL,
  reviewedCartOf,
  SALES_BUYERS,
  seedDemoData,
  seedDemoSales,
  SOLD_OUT_MODEL,
  type DemoDataTools,
} from './demo-data.js';
import { DEMO_ACCOUNTS } from './demo-accounts.js';
import { SEED_PRODUCTS } from './catalogue-seed.data.js';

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
        updateManyAndReturn: vi.fn().mockResolvedValue([{ id: 7n }]),
        findFirst: vi.fn(({ where }: { where: { model: string } }) =>
          Promise.resolve({ id: BigInt(where.model.length) }),
        ),
      },
      productVariant: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      $transaction: vi.fn((run: (tx: unknown) => unknown) => run(fake.prisma)),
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
    fake.prisma.delivery.findMany
      .mockResolvedValueOnce([{ id: 1n }])
      .mockResolvedValueOnce([{ id: 2n }, { id: 3n }])
      .mockResolvedValueOnce([{ id: 4n }, { id: 5n }])
      .mockResolvedValueOnce([{ id: 6n }]);
    const result = await seedDemoData(t, 'customer-1');

    expect(result).toEqual({
      ordersCreated: 4,
      ordersAlreadyThere: false,
      soldOut: SOLD_OUT_MODEL,
    });
    expect(fake.checkout.placeOrder).toHaveBeenCalledTimes(4);
    expect(fake.deliveries.updateStatus).toHaveBeenCalledTimes(8);
    expect(fake.deliveries.updateStatus).toHaveBeenNthCalledWith(
      7,
      6n,
      'in_transit',
    );
    expect(fake.deliveries.updateStatus).toHaveBeenLastCalledWith(
      6n,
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
    expect(fake.prisma.product.updateManyAndReturn).toHaveBeenCalledWith({
      where: { model: SOLD_OUT_MODEL },
      data: { stockQuantity: 0 },
      select: { id: true },
    });
    expect(fake.prisma.productVariant.updateMany).toHaveBeenCalledWith({
      where: { productId: { in: [7n] }, size: { not: null } },
      data: { stockQuantity: 0 },
    });
  });

  it.each([3, 4])(
    'leaves an existing history of %i orders alone',
    async (count) => {
      const { fake, tools: t } = tools(count);
      const result = await seedDemoData(t, 'customer-1');

      expect(result.ordersAlreadyThere).toBe(true);
      expect(result.ordersCreated).toBe(0);
      expect(fake.checkout.placeOrder).not.toHaveBeenCalled();
      expect(fake.prisma.order.update).not.toHaveBeenCalled();
      expect(fake.reviews.submit).not.toHaveBeenCalled();
      expect(fake.prisma.product.updateManyAndReturn).toHaveBeenCalledTimes(1);
    },
  );

  it('says what to run first when the catalogue is missing', async () => {
    const { fake, tools: t } = tools(0);
    fake.prisma.product.updateManyAndReturn.mockResolvedValue([]);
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

const BUYER_IDS = {
  'riley@rally.store': 'riley-1',
  'morgan@rally.store': 'morgan-1',
  'sam@rally.store': 'sam-1',
};

/** Fakes the tools with a catalogue that has the real stock, and sells the way checkout does. */
function salesTools(buyersWithOrders: readonly string[] = []) {
  const stock = new Map(SEED_PRODUCTS.map((p) => [p.model, p.stock]));
  const popularity = new Map<string, number>();
  const modelOf = new Map<string, string>();
  const baskets = new Map<string, string[]>();
  const orders: { buyer: string; models: string[] }[] = [];
  const delivered: bigint[] = [];
  const dated: { id: bigint; createdAt: Date }[] = [];
  const ordered = new Set(buyersWithOrders);
  let orderId = 500;

  const sell = (models: readonly string[]) => {
    for (const model of models) {
      stock.set(model, stock.get(model)! - 1);
      popularity.set(model, (popularity.get(model) ?? 0) + 1);
    }
  };
  // What Casey's orders already sold, through the same checkout.
  sell(DEMO_ORDERS.flatMap((order) => order.models));

  const fake = {
    prisma: {
      product: {
        findFirst: vi.fn(({ where }: { where: { model: string } }) => {
          const id = String(
            SEED_PRODUCTS.findIndex((p) => p.model === where.model) + 1,
          );
          modelOf.set(id, where.model);
          return Promise.resolve({ id: BigInt(id) });
        }),
        updateMany: vi.fn(
          ({
            where,
            data,
          }: {
            where: { model: string };
            data: { stockQuantity: number };
          }) => {
            if (!stock.has(where.model)) return Promise.resolve({ count: 0 });
            stock.set(where.model, data.stockQuantity);
            return Promise.resolve({ count: 1 });
          },
        ),
      },
      order: {
        count: vi.fn(({ where }: { where: { userId: string } }) =>
          Promise.resolve(ordered.has(where.userId) ? 3 : 0),
        ),
        update: vi.fn(
          ({
            where,
            data,
          }: {
            where: { id: bigint };
            data: { createdAt: Date };
          }) => {
            dated.push({ id: where.id, createdAt: data.createdAt });
            return Promise.resolve({});
          },
        ),
      },
      delivery: { findMany: vi.fn().mockResolvedValue([{ id: 1n }]) },
    },
    carts: {
      addItem: vi.fn((owner: string, id: string) => {
        baskets.set(owner, [...(baskets.get(owner) ?? []), modelOf.get(id)!]);
        return Promise.resolve([]);
      }),
    },
    cartView: {
      view: vi.fn((owner: string) =>
        Promise.resolve({
          items: (baskets.get(owner) ?? []).map((model) => ({
            productId: model,
            quantity: 1,
            lineTotal: 50,
          })),
        }),
      ),
    },
    checkout: {
      placeOrder: vi.fn((buyer: string) => {
        const models = baskets.get(`user:${buyer}`) ?? [];
        baskets.delete(`user:${buyer}`);
        sell(models);
        orders.push({ buyer, models });
        return Promise.resolve({ orderId: String(++orderId) });
      }),
    },
    deliveries: {
      updateStatus: vi.fn((_id: bigint, status: string) => {
        if (status === 'delivered') delivered.push(BigInt(orderId));
        return Promise.resolve({});
      }),
    },
  };
  return {
    fake,
    stock,
    popularity,
    orders,
    delivered,
    dated,
    tools: fake as unknown as DemoDataTools,
  };
}

describe('the sales of the extra buyers', () => {
  it('has three buyers apart from the other demo accounts', () => {
    const others = [...DEMO_ACCOUNTS, HISTORY_CUSTOMER].map((a) => a.email);
    expect(SALES_BUYERS.map((b) => b.email)).toEqual(Object.keys(BUYER_IDS));
    for (const buyer of SALES_BUYERS) {
      expect(others).not.toContain(buyer.email);
      expect(buyer.password).toBe('Rally1234');
    }
  });

  it('are 10 to 14 orders over about 12 products, 4 to 21 days old except one', () => {
    expect(DEMO_SALES.length).toBeGreaterThanOrEqual(10);
    expect(DEMO_SALES.length).toBeLessThanOrEqual(14);
    expect(new Set(DEMO_SALES.flatMap((s) => s.models)).size).toBe(12);
    for (const sale of DEMO_SALES) {
      expect(new Set(sale.models).size).toBe(sale.models.length);
      expect(sale.hoursAgo).toBeGreaterThanOrEqual(96);
      expect(Object.keys(BUYER_IDS)).toContain(sale.buyer);
    }
    // One order is too old to be returned, to show the 30-day rule.
    const old = DEMO_SALES.filter((sale) => sale.hoursAgo > 504);
    expect(old.map((sale) => sale.hoursAgo)).toEqual([960]);
  });

  it('place each order once, deliver it and date it', async () => {
    const { fake, orders, dated, tools: t } = salesTools();
    const result = await seedDemoSales(t, BUYER_IDS);

    expect(result).toEqual({
      ordersCreated: DEMO_SALES.length,
      buyersSkipped: 0,
    });
    expect(fake.checkout.placeOrder).toHaveBeenCalledTimes(DEMO_SALES.length);
    for (const buyer of Object.values(BUYER_IDS)) {
      const mine = DEMO_SALES.filter(
        (s) => BUYER_IDS[s.buyer as keyof typeof BUYER_IDS] === buyer,
      );
      expect(
        orders.filter((o) => o.buyer === buyer).map((o) => o.models),
      ).toEqual(mine.map((s) => s.models));
    }
    // Two steps (in transit, delivered) for the one delivery of each order.
    expect(fake.deliveries.updateStatus).toHaveBeenCalledTimes(
      DEMO_SALES.length * 2,
    );
    expect(fake.deliveries.updateStatus.mock.calls.at(-1)?.[1]).toBe(
      'delivered',
    );
    expect(dated).toHaveLength(DEMO_SALES.length);
    for (const { createdAt } of dated) {
      expect(Date.now() - createdAt.getTime()).toBeGreaterThanOrEqual(
        96 * 3_600_000 - 1000,
      );
    }
  });

  it('have a payment and an invoice of the same date as the order', async () => {
    const { fake, tools: t } = salesTools();
    await seedDemoSales(t, BUYER_IDS);

    expect(fake.prisma.order.update).toHaveBeenCalledTimes(DEMO_SALES.length);
    for (const [{ data }] of fake.prisma.order.update.mock.calls) {
      expect(data).toEqual({
        createdAt: expect.any(Date),
        invoice: { update: { issuedAt: data.createdAt } },
        payments: {
          updateMany: { where: {}, data: { processedAt: data.createdAt } },
        },
      });
    }
  });

  it('give the products these units sold, most popular first', async () => {
    const { fake, popularity, tools: t } = salesTools();
    await seedDemoSales(t, BUYER_IDS);

    const top = [...popularity.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
    expect(top).toEqual([
      ['PM-BTL-RED', 7],
      ['NK-AF1-WHT', 6],
      ['AD-3STR-BLK', 5],
      ['GY-MAT-SET2', 4],
      ['NK-EGOLI-WHT', 3],
      ['AD-CAP-BLU', 2],
    ]);
    // Everything else sold stays at one unit.
    expect(
      [...popularity.entries()].filter(([, units]) => units === 1),
    ).toHaveLength(popularity.size - 6);
    // The only direct product write sets the demo stock quantity.
    expect(fake.prisma.product.updateMany.mock.calls).toEqual([
      [{ where: { model: LOW_STOCK_MODEL }, data: { stockQuantity: 1 } }],
    ]);
  });

  it('ends with exactly one unit of the demo watch without selling it', async () => {
    const { stock, popularity, tools: t } = salesTools();
    await seedDemoSales(t, BUYER_IDS);

    expect(stock.get(LOW_STOCK_MODEL)).toBe(1);
    expect(popularity.has(LOW_STOCK_MODEL)).toBe(false);
  });

  it('leaves the protected demo things as they are', async () => {
    const { stock, popularity, tools: t } = salesTools();
    await seedDemoSales(t, BUYER_IDS);
    const bought = DEMO_SALES.flatMap((s) => s.models);

    expect(bought).not.toContain(SOLD_OUT_MODEL);
    expect(bought).not.toContain('PM-LIGA-GLD');
    expect(popularity.has(SOLD_OUT_MODEL)).toBe(false);
    expect(stock.get(SOLD_OUT_MODEL)).toBe(0);
    expect(stock.get('PM-LIGA-GLD')).toBe(0);
    // Jamie is not a buyer here, and Casey's own orders are not repeated.
    expect(SALES_BUYERS.map((b) => b.email)).not.toContain('jamie@rally.store');
    expect(SALES_BUYERS.map((b) => b.email)).not.toContain(
      HISTORY_CUSTOMER.email,
    );
    // No other product runs out because of these orders.
    for (const [model, left] of stock) {
      if (model !== SOLD_OUT_MODEL && model !== 'PM-LIGA-GLD') {
        expect(left, model).toBeGreaterThan(0);
      }
    }
  });

  it('restores one demo watch without adding orders on reruns', async () => {
    const { fake, stock, tools: t } = salesTools(Object.values(BUYER_IDS));
    stock.set(LOW_STOCK_MODEL, 0);
    const result = await seedDemoSales(t, BUYER_IDS);

    expect(result).toEqual({ ordersCreated: 0, buyersSkipped: 3 });
    expect(stock.get(LOW_STOCK_MODEL)).toBe(1);
    expect(fake.checkout.placeOrder).not.toHaveBeenCalled();
    expect(fake.carts.addItem).not.toHaveBeenCalled();
    expect(fake.deliveries.updateStatus).not.toHaveBeenCalled();
  });

  it('fill in only the buyer who has no orders yet', async () => {
    const { orders, tools: t } = salesTools(['riley-1', 'sam-1']);
    const result = await seedDemoSales(t, BUYER_IDS);

    expect(result.buyersSkipped).toBe(2);
    expect(new Set(orders.map((o) => o.buyer))).toEqual(new Set(['morgan-1']));
  });

  it('say what to run first when a buyer account is missing', async () => {
    const { tools: t } = salesTools();
    await expect(seedDemoSales(t, {})).rejects.toThrow(/riley@rally.store/);
  });

  it('say what to run first when the catalogue is missing', async () => {
    const { fake, tools: t } = salesTools();
    fake.prisma.product.findFirst.mockResolvedValue(null as never);
    await expect(seedDemoSales(t, BUYER_IDS)).rejects.toThrow(/seed:catalogue/);
  });

  it('reports a missing demo watch even when all buyers already have orders', async () => {
    const { stock, tools: t } = salesTools(Object.values(BUYER_IDS));
    stock.delete(LOW_STOCK_MODEL);
    await expect(seedDemoSales(t, BUYER_IDS)).rejects.toThrow(
      `The product ${LOW_STOCK_MODEL} is missing. Run npm run seed:catalogue first.`,
    );
  });
});
