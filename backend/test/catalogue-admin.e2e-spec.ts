import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { createTestJwt } from './helpers/jwt.js';
import { makeProfile } from './helpers/profile.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { JWKS } from '../src/auth/jwks.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SupabaseAdminService } from '../src/supabase/supabase-admin.service.js';

/**
 * SCRUM-36 and SCRUM-37. The product manager's products, categories and stock through the real
 * guards, validation and routing, with a small in-memory stand-in for the two tables.
 */
describe('Catalogue management (e2e)', () => {
  let app: INestApplication;
  let jwt: Awaited<ReturnType<typeof createTestJwt>>;

  const profiles = {
    'customer-1': makeProfile({ id: 'customer-1', role: 'customer' }),
    'product-1': makeProfile({ id: 'product-1', role: 'product_manager' }),
    'sales-1': makeProfile({ id: 'sales-1', role: 'sales_manager' }),
    'support-1': makeProfile({ id: 'support-1', role: 'support_agent' }),
  } as const;
  type Who = keyof typeof profiles;

  type CategoryRow = {
    id: bigint;
    name: string;
    slug: string;
    description: string | null;
    displayOrder: number;
    isActive: boolean;
  };
  type ProductRow = {
    id: bigint;
    sku: string;
    serialNumber: string;
    name: string;
    categoryId: bigint;
    stockQuantity: number;
    isActive: boolean;
    [field: string]: unknown;
  };
  let categories: CategoryRow[] = [];
  let products: ProductRow[] = [];

  const withCategory = (row: ProductRow) => ({
    ...row,
    category: categories.find((c) => c.id === row.categoryId)!,
    variants: [],
  });
  const activeCount = (id: bigint) =>
    products.filter((p) => p.categoryId === id && p.isActive).length;
  /** The two row locks: a product for a stock count, otherwise a category. */
  const locked = (sql: TemplateStringsArray, id: bigint) => {
    if (sql.join('').includes('public.products')) {
      const product = products.find((p) => p.id === id && p.isActive);
      return Promise.resolve(product ? [{ id }] : []);
    }
    const row = categories.find((c) => c.id === id);
    return Promise.resolve(row ? [{ id: row.id, is_active: row.isActive }] : []);
  };

  const tables = {
    product: {
      findMany: vi.fn(() => Promise.resolve(products.map(withCategory))),
      findFirst: vi.fn(
        ({ where }: { where: { OR: [{ sku: string }, { serialNumber: string }] } }) =>
          Promise.resolve(
            products.find(
              (p) =>
                p.sku === where.OR[0].sku ||
                p.serialNumber === where.OR[1].serialNumber,
            ) ?? null,
          ),
      ),
      findUnique: vi.fn(({ where }: { where: { id: bigint } }) => {
        const row = products.find((p) => p.id === where.id);
        return Promise.resolve(row ? withCategory(row) : null);
      }),
      findUniqueOrThrow: vi.fn(({ where }: { where: { id: bigint } }) => {
        const row = products.find((p) => p.id === where.id);
        return row
          ? Promise.resolve(withCategory(row))
          : Promise.reject(new Error('No Product found'));
      }),
      update: vi.fn(
        ({ where, data }: { where: { id: bigint }; data: { stockQuantity: number } }) =>
          Promise.resolve(
            Object.assign(products.find((p) => p.id === where.id)!, data),
          ),
      ),
      create: vi.fn(({ data }: { data: Record<string, unknown> }) => {
        const row = {
          warrantyTerm: '24 months',
          imageUrl: null,
          ...data,
          id: BigInt(products.length + 1),
          isActive: true,
        } as unknown as ProductRow;
        products.push(row);
        return Promise.resolve(withCategory(row));
      }),
      count: vi.fn(({ where }: { where: { categoryId: bigint } }) =>
        Promise.resolve(activeCount(where.categoryId)),
      ),
      updateMany: vi.fn(
        ({
          where,
          data,
        }: {
          where: { id: bigint; isActive?: boolean; stockQuantity?: { gte: number; lte: number } };
          data: { isActive?: boolean; stockQuantity?: { increment: number } };
        }) => {
          const row = products.find(
            (p) =>
              p.id === where.id &&
              (where.isActive === undefined || p.isActive === where.isActive) &&
              (where.stockQuantity === undefined ||
                (p.stockQuantity >= where.stockQuantity.gte &&
                  p.stockQuantity <= where.stockQuantity.lte)),
          );
          if (!row) return Promise.resolve({ count: 0 });
          if (data.isActive !== undefined) row.isActive = data.isActive;
          if (data.stockQuantity) row.stockQuantity += data.stockQuantity.increment;
          return Promise.resolve({ count: 1 });
        },
      ),
    },
    category: {
      findUnique: vi.fn(({ where }: { where: { slug: string } }) =>
        Promise.resolve(categories.find((c) => c.slug === where.slug) ?? null),
      ),
      findMany: vi.fn(
        (args: { where?: { isActive?: boolean } } = {}) =>
          Promise.resolve(
            categories
              .filter(
                (c) =>
                  args.where?.isActive === undefined ||
                  c.isActive === args.where.isActive,
              )
              .map((c) => ({ ...c, _count: { products: activeCount(c.id) } })),
          ),
      ),
      aggregate: vi.fn(() =>
        Promise.resolve({
          _max: { displayOrder: Math.max(0, ...categories.map((c) => c.displayOrder)) },
        }),
      ),
      create: vi.fn(({ data }: { data: Omit<CategoryRow, 'id' | 'isActive'> }) => {
        const row = { ...data, id: BigInt(categories.length + 1), isActive: true };
        categories.push(row);
        return Promise.resolve(row);
      }),
      update: vi.fn(
        ({ where, data }: { where: { id: bigint }; data: { isActive: boolean } }) => {
          const row = categories.find((c) => c.id === where.id)!;
          row.isActive = data.isActive;
          return Promise.resolve(row);
        },
      ),
    },
  };
  const db = {
    ...tables,
    $queryRaw: vi.fn(locked),
    $transaction: vi.fn((work: (tx: unknown) => unknown) =>
      work({ ...tables, $queryRaw: locked }),
    ),
    profile: {
      findUnique: vi.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(profiles[where.id as Who] ?? null),
      ),
    },
    onModuleInit: () => undefined,
    onModuleDestroy: () => undefined,
  };

  const NEW_PRODUCT = {
    sku: 'RLY-P-0100',
    name: 'Court Grip',
    model: 'CG-25',
    serialNumber: 'R-10001',
    description: 'Indoor court shoe.',
    categoryId: 1,
    stock: 4,
    price: 89.5,
    warrantyStatus: 'active',
    distributor: 'Rally Sports',
  };

  const server = () => request(app.getHttpServer());
  const as = async (who: Who) => `Bearer ${await jwt.sign({ sub: who })}`;

  beforeAll(async () => {
    jwt = await createTestJwt();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(JWKS)
      .useValue(jwt.jwks)
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(SupabaseAdminService)
      .useValue({ auth: {} })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    categories = [
      { id: 1n, name: 'Running', slug: 'running', description: null, displayOrder: 1, isActive: true },
      { id: 2n, name: 'Tennis', slug: 'tennis', description: null, displayOrder: 2, isActive: true },
    ];
    products = [
      {
        id: 1n,
        sku: 'RLY-P-0001',
        serialNumber: 'R-00001',
        name: 'AeroStride Pro',
        model: 'AS-PRO-25',
        description: 'Road shoe.',
        categoryId: 1n,
        price: '120.00',
        cost: null,
        discountRate: '0',
        popularity: 0,
        averageRating: '0',
        reviewCount: 0,
        stockQuantity: 3,
        warrantyStatus: 'active',
        warrantyTerm: '24 months',
        distributor: 'Rally Sports',
        imageUrl: null,
        isActive: true,
      },
    ];
  });

  describe('who can use it', () => {
    const routes = [
      ['get', '/api/staff/products', undefined],
      ['post', '/api/staff/products', NEW_PRODUCT],
      ['patch', '/api/staff/products/1/stock', { change: 1 }],
      [
        'patch',
        '/api/staff/product-manager/products/1/stock',
        { expectedStock: 3, stock: 5 },
      ],
      ['delete', '/api/staff/products/1', undefined],
      ['get', '/api/staff/categories', undefined],
      ['post', '/api/staff/categories', { name: 'Cycling' }],
      ['delete', '/api/staff/categories/2', undefined],
    ] as const;

    it.each(routes)('asks a guest to sign in for %s %s', async (method, path, body) => {
      const res = await server()[method](path).send(body);
      expect(res.status).toBe(401);
    });

    it.each(
      (['customer-1', 'sales-1', 'support-1'] as const).flatMap((who) =>
        routes.map(([method, path, body]) => [who, method, path, body] as const),
      ),
    )('refuses %s with 403 on %s %s', async (who, method, path, body) => {
      const res = await server()[method](path)
        .set('Authorization', await as(who))
        .send(body);
      expect(res.status).toBe(403);
    });

    it('changes nothing for the refused roles', () => {
      expect(tables.product.create).not.toHaveBeenCalled();
      expect(tables.product.updateMany).not.toHaveBeenCalled();
      expect(tables.product.update).not.toHaveBeenCalled();
      expect(tables.category.create).not.toHaveBeenCalled();
      expect(tables.category.update).not.toHaveBeenCalled();
    });
  });

  describe('products (SCRUM-36)', () => {
    it('lists every product with its cost and stock', async () => {
      const res = await server()
        .get('/api/staff/products')
        .set('Authorization', await as('product-1'));
      expect(res.status).toBe(200);
      expect(res.body).toEqual([
        expect.objectContaining({
          id: 1,
          sku: 'RLY-P-0001',
          categoryName: 'Running',
          price: 120,
          cost: null,
          stock: 3,
          isActive: true,
        }),
      ]);
    });

    it('adds a product with all required properties and an optional cost', async () => {
      const res = await server()
        .post('/api/staff/products')
        .set('Authorization', await as('product-1'))
        .send({ ...NEW_PRODUCT, cost: 40 });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        sku: 'RLY-P-0100',
        categoryName: 'Running',
        price: 89.5,
        cost: 40,
        stock: 4,
        isActive: true,
      });
    });

    it('rejects a zero selling price before inserting the product', async () => {
      tables.product.create.mockClear();
      const res = await server()
        .post('/api/staff/products')
        .set('Authorization', await as('product-1'))
        .send({ ...NEW_PRODUCT, price: 0 });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('Price must be at least 0.01.');
      expect(tables.product.create).not.toHaveBeenCalled();
    });

    it.each([
      ['omitted', {}, null],
      ['zero', { cost: 0 }, 0],
    ] as const)(
      'creates a product priced at 0.01 with %s cost',
      async (_label, costInput, expectedCost) => {
        const res = await server()
          .post('/api/staff/products')
          .set('Authorization', await as('product-1'))
          .send({ ...NEW_PRODUCT, price: 0.01, ...costInput });

        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({ price: 0.01, cost: expectedCost });
        expect(products.at(-1)).toMatchObject({ price: 0.01, cost: expectedCost });
      },
    );

    it('rejects a product with missing properties', async () => {
      const res = await server()
        .post('/api/staff/products')
        .set('Authorization', await as('product-1'))
        .send({ sku: 'RLY-P-0101', name: 'Half a product' });
      expect(res.status).toBe(400);
      expect(products).toHaveLength(1);
    });

    it('refuses a product ID that is already used', async () => {
      const res = await server()
        .post('/api/staff/products')
        .set('Authorization', await as('product-1'))
        .send({ ...NEW_PRODUCT, sku: 'RLY-P-0001' });
      expect(res.status).toBe(409);
    });

    it('archives a product; the shop no longer offers it but the row stays', async () => {
      const res = await server()
        .delete('/api/staff/products/1')
        .set('Authorization', await as('product-1'));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: 1, isActive: false });
      expect(products[0].isActive).toBe(false);
    });

    it('answers 404 for an unknown product and 400 for a bad id', async () => {
      const auth = await as('product-1');
      expect((await server().delete('/api/staff/products/99').set('Authorization', auth)).status).toBe(404);
      expect((await server().delete('/api/staff/products/abc').set('Authorization', auth)).status).toBe(400);
    });
  });

  describe('stock (SCRUM-37)', () => {
    const changeStock = async (change: unknown, id = 1) =>
      server()
        .patch(`/api/staff/products/${id}/stock`)
        .set('Authorization', await as('product-1'))
        .send({ change });

    it('increases and decreases the stock', async () => {
      expect((await changeStock(5)).body).toMatchObject({ stock: 8 });
      expect((await changeStock(-8)).body).toMatchObject({ stock: 0 });
    });

    it('never goes below 0', async () => {
      const res = await changeStock(-4);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        'Stock cannot go below 0. There are only 3 in stock.',
      );
      expect(products[0].stockQuantity).toBe(3);
    });

    it.each([0, 1.5, '2', null])('rejects a change of %j', async (change) => {
      expect((await changeStock(change)).status).toBe(400);
    });

    it('answers 404 for an unknown product', async () => {
      expect((await changeStock(1, 99)).status).toBe(404);
    });
  });

  describe('stock count (SCRUM-114)', () => {
    const setStock = async (body: object, id: number | string = 1) =>
      server()
        .patch(`/api/staff/product-manager/products/${id}/stock`)
        .set('Authorization', await as('product-1'))
        .send(body);

    it('lets the product manager set the stock', async () => {
      const res = await setStock({ expectedStock: 3, stock: 7 });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: 1, stock: 7 });
      expect(products[0].stockQuantity).toBe(7);
    });

    it('answers 409 to an old number and changes nothing', async () => {
      expect((await setStock({ expectedStock: 2, stock: 7 })).status).toBe(409);
      expect(products[0].stockQuantity).toBe(3);
    });

    it.each([
      { stock: 7 },
      { expectedStock: 3, stock: -1 },
      { expectedStock: 3, stock: 1.5 },
      { expectedStock: 3, stock: 7, variantId: 'abc' },
    ])('answers 400 to %j', async (body) => {
      expect((await setStock(body)).status).toBe(400);
      expect(products[0].stockQuantity).toBe(3);
    });

    it('answers 404 for an unknown or archived product and an unknown size', async () => {
      const body = { expectedStock: 3, stock: 7 };
      expect((await setStock(body, 99)).status).toBe(404);
      expect((await setStock({ ...body, variantId: '5' })).status).toBe(404);
      products[0].isActive = false;
      expect((await setStock(body)).status).toBe(404);
    });
  });

  describe('categories (SCRUM-36)', () => {
    it('adds a category the shop then lists', async () => {
      const res = await server()
        .post('/api/staff/categories')
        .set('Authorization', await as('product-1'))
        .send({ name: 'Cycling' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ name: 'Cycling', slug: 'cycling', isActive: true });

      const shop = await server().get('/api/categories');
      expect(shop.body.map((c: { slug: string }) => c.slug)).toContain('cycling');
    });

    it('refuses a name that exists in another letter case', async () => {
      const res = await server()
        .post('/api/staff/categories')
        .set('Authorization', await as('product-1'))
        .send({ name: 'running' });
      expect(res.status).toBe(409);
    });

    it('archives an empty category and the shop stops listing it', async () => {
      const res = await server()
        .delete('/api/staff/categories/2')
        .set('Authorization', await as('product-1'));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: 2, isActive: false });

      const shop = await server().get('/api/categories');
      expect(shop.body.map((c: { slug: string }) => c.slug)).toEqual(['running']);
      expect((await server().get('/api/products?category=tennis')).status).toBe(404);
    });

    it('refuses to archive a category with active products', async () => {
      const res = await server()
        .delete('/api/staff/categories/1')
        .set('Authorization', await as('product-1'));
      expect(res.status).toBe(409);
      expect(categories[0].isActive).toBe(true);
    });

    it('lets a category be archived once its products are archived', async () => {
      const auth = await as('product-1');
      await server().delete('/api/staff/products/1').set('Authorization', auth);
      const res = await server().delete('/api/staff/categories/1').set('Authorization', auth);
      expect(res.status).toBe(200);
    });

    it('refuses a new product in an archived category', async () => {
      categories[1].isActive = false;
      const res = await server()
        .post('/api/staff/products')
        .set('Authorization', await as('product-1'))
        .send({ ...NEW_PRODUCT, categoryId: 2 });
      expect(res.status).toBe(409);
    });
  });
});
