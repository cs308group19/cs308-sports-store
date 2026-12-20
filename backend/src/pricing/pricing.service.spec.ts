import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { BulkDiscountDto, UpdatePricingDto } from './pricing.dto.js';
import { PricingService, toPricingRow } from './pricing.service.js';
import type {
  WishlistDiscountEmail,
  WishlistDiscountMailer,
} from './wishlist-discount.mailer.js';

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

const product = (id: bigint, name: string, price = '100.00'): Row => ({
  id,
  name,
  model: `M-${id}`,
  stockQuantity: 5,
  isActive: true,
  price,
  discountRate: '0.00',
  cost: '40.00',
  category: { name: 'Running' },
});

/** A product table in memory. A failed transaction puts every row back as it was. */
function fakePrisma(initial: Row[]) {
  let rows = initial.map((row) => ({ ...row }));
  const inIds = (where: { id: { in: bigint[] } }) =>
    rows.filter((row) => where.id.in.includes(row.id));
  const byName = (a: Row, b: Row) =>
    a.name.localeCompare(b.name) || Number(a.id - b.id);
  const product = {
    findMany: vi.fn(({ where }: { where?: { id: { in: bigint[] } } }) =>
      Promise.resolve((where ? inIds(where) : [...rows]).sort(byName)),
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
  const $queryRaw = vi.fn(
    async (
      strings: TemplateStringsArray,
      ...values: unknown[]
    ): Promise<unknown[]> => {
      const sql = strings.join('?');
      if (sql.includes('FOR NO KEY UPDATE')) {
        const joined = values[0] as { values?: bigint[] } | undefined;
        const ids = joined?.values ?? [];
        return inIds({ id: { in: ids } })
          .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
          .map(({ id }) => ({ id }));
      }
      return capturedNotices();
    },
  );
  const prisma = {
    $queryRaw,
    capturedNotices,
    product,
    $transaction: vi.fn(async (run: (tx: unknown) => Promise<unknown>) => {
      const before = rows.map((row) => ({ ...row }));
      try {
        return await run({ product, $queryRaw });
      } catch (error) {
        rows = before;
        throw error;
      }
    }),
  };
  return { prisma, rows: () => rows };
}

describe('PricingService (SCRUM-38)', () => {
  let db: ReturnType<typeof fakePrisma>;
  let service: PricingService;
  let mailer: { enqueue: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    db = fakePrisma([
      product(2n, 'Trail Shoe', '19.99'),
      product(1n, 'Ball'),
      product(3n, 'Ball', '0.05'),
    ]);
    mailer = { enqueue: vi.fn() };
    service = new PricingService(
      db.prisma as unknown as PrismaService,
      mailer as unknown as WishlistDiscountMailer,
    );
  });

  it('lists every product by name, then id, with the sale price', async () => {
    const list = await service.list();
    expect(list.map((row) => row.id)).toEqual(['1', '3', '2']);
    expect(list[2]).toEqual({
      id: '2',
      name: 'Trail Shoe',
      model: 'M-2',
      category: 'Running',
      stock: 5,
      isActive: true,
      price: 19.99,
      discountRate: 0,
      salePrice: 19.99,
      cost: 40,
    });
  });

  it('changes only the price', async () => {
    const row = await service.update(2n, { price: 25.5 });
    expect(db.prisma.product.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [2n] } },
      data: { price: '25.50' },
    });
    expect(row).toMatchObject({
      price: 25.5,
      discountRate: 0,
      salePrice: 25.5,
    });
  });

  it('changes only the discount, rounding the sale price like the catalogue', async () => {
    const row = await service.update(2n, { discountRate: 50 });
    expect(db.prisma.product.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [2n] } },
      data: { discountRate: '50.00' },
    });
    // 19.99 at 50% is 9.995, which the trigger and the shop both round to 10.00.
    expect(row).toMatchObject({
      price: 19.99,
      discountRate: 50,
      salePrice: 10,
    });
  });

  it('changes the price and the discount together', async () => {
    const row = await service.update(1n, { price: 80, discountRate: 12.5 });
    expect(db.prisma.product.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [1n] } },
      data: { price: '80.00', discountRate: '12.50' },
    });
    expect(row).toMatchObject({ price: 80, discountRate: 12.5, salePrice: 70 });
  });

  it('answers 400 when neither a price nor a discount is sent', async () => {
    await expect(service.update(1n, {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(db.prisma.product.updateMany).not.toHaveBeenCalled();
  });

  it('answers 404 for a product that does not exist', async () => {
    await expect(service.update(99n, { price: 10 })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('gives several products the same discount at once', async () => {
    const rows = await service.applyDiscount([1n, 2n], 20);
    expect(rows.map(({ id, salePrice }) => ({ id, salePrice }))).toEqual([
      { id: '1', salePrice: 80 },
      { id: '2', salePrice: 15.99 },
    ]);
  });

  it('changes nothing when one of the products does not exist', async () => {
    await expect(
      service.applyDiscount([1n, 99n, 2n], 20),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(db.rows().every((row) => row.discountRate === '0.00')).toBe(true);
    expect(db.prisma.product.updateMany).not.toHaveBeenCalled();
    expect(db.prisma.capturedNotices).not.toHaveBeenCalled();
    expect(mailer.enqueue).not.toHaveBeenCalled();
  });

  it('queues the captured notices only after the transaction commits', async () => {
    const notice = {
      id: 12n,
      email: 'owner@example.invalid',
      title: 'Ball',
      body: '$80.00',
    };
    db.prisma.capturedNotices.mockResolvedValue([notice]);
    const transaction = db.prisma.$transaction.getMockImplementation()!;
    db.prisma.$transaction.mockImplementation(async (run) => {
      const result = await transaction(run);
      expect(mailer.enqueue).not.toHaveBeenCalled();
      return result;
    });

    await expect(
      service.update(1n, { discountRate: 20 }),
    ).resolves.toMatchObject({
      salePrice: 80,
    });
    expect(mailer.enqueue).toHaveBeenCalledExactlyOnceWith([notice]);
  });

  it('counts a product sent twice once and locks rows in ascending id order first', async () => {
    const rows = await service.applyDiscount([3n, 3n, 1n], 10);
    const lockCall = db.prisma.$queryRaw.mock.calls[0];
    expect((lockCall[0] as TemplateStringsArray).join('?')).toContain(
      'ORDER BY id FOR NO KEY UPDATE',
    );
    expect((lockCall[1] as { values: bigint[] }).values).toEqual([1n, 3n]);
    expect(db.prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      db.prisma.product.updateMany.mock.invocationCallOrder[0],
    );
    expect(db.prisma.product.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [1n, 3n] } },
      data: { discountRate: '10.00' },
    });
    expect(rows.map((row) => row.id)).toEqual(['1', '3']);
  });

  it('removes a discount with a rate of 0', async () => {
    await service.applyDiscount([1n], 30);
    const [row] = await service.applyDiscount([1n], 0);
    expect(row).toMatchObject({ discountRate: 0, salePrice: 100 });
  });

  it('keeps an unknown cost as null', () => {
    expect(toPricingRow({ ...product(4n, 'X'), cost: null }).cost).toBeNull();
  });
});

describe('pricing bodies through the global ValidationPipe options', () => {
  const errors = async <T extends object>(cls: new () => T, data: object) =>
    (
      await validate(plainToInstance(cls, data), {
        whitelist: true,
        forbidNonWhitelisted: true,
      })
    ).map((error) => error.property);

  it.each([{ price: 0.01 }, { price: 1_000_000 }, { discountRate: 99 }, {}])(
    'accepts %o',
    async (body) => {
      await expect(errors(UpdatePricingDto, body)).resolves.toEqual([]);
    },
  );

  it.each([
    [{ price: 0 }, 'price'],
    [{ price: 10.123 }, 'price'],
    [{ price: 1_000_000.01 }, 'price'],
    [{ price: '10' }, 'price'],
    [{ price: null }, 'price'],
    [{ discountRate: 100 }, 'discountRate'],
    [{ discountRate: -1 }, 'discountRate'],
    [{ discountRate: 5.555 }, 'discountRate'],
    [{ price: 10, cost: 1 }, 'cost'],
  ])('rejects %o', async (body, property) => {
    await expect(errors(UpdatePricingDto, body)).resolves.toContain(property);
  });

  it('rejects an empty, oversized or non-string id list', async () => {
    const tooMany = Array.from({ length: 201 }, (_, i) => String(i + 1));
    for (const productIds of [[], tooMany, [1], 'abc']) {
      await expect(
        errors(BulkDiscountDto, { productIds, discountRate: 10 }),
      ).resolves.toContain('productIds');
    }
  });

  it('requires a discount rate for several products', async () => {
    await expect(
      errors(BulkDiscountDto, { productIds: ['1'] }),
    ).resolves.toContain('discountRate');
  });
});
