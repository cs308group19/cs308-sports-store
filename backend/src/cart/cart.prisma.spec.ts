import { describe, expect, it, vi } from 'vitest';
import { PRODUCT_SIZES_SELECT } from '../products/product.select.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PrismaCartStore, PrismaProductLookup } from './cart.prisma.js';

const GUEST = 'guest:3f2b8c1e-5d4a-4f6b-9a7c-1e2d3c4b5a69';

function fakePrisma() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 7n }]),
    cart: { findUnique: vi.fn().mockResolvedValue(null) },
    product: { findMany: vi.fn().mockResolvedValue([]) },
    cartItem: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const prisma = {
    cart: { findUnique: vi.fn() },
    product: { findFirst: vi.fn() },
    $transaction: vi.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  return { prisma, tx, service: prisma as unknown as PrismaService };
}

describe('PrismaCartStore.load', () => {
  it('returns an empty list when the owner has no cart', async () => {
    const { prisma, service } = fakePrisma();
    prisma.cart.findUnique.mockResolvedValue(null);

    await expect(
      new PrismaCartStore(service).load('guest:token-value-1234'),
    ).resolves.toEqual([]);
    expect(prisma.cart.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { guestToken: 'token-value-1234' } }),
    );
  });

  it('turns stored product ids into strings', async () => {
    const { prisma, service } = fakePrisma();
    prisma.cart.findUnique.mockResolvedValue({
      items: [{ productId: 42n, quantity: 3 }],
    });

    await expect(
      new PrismaCartStore(service).load('user:user-uuid'),
    ).resolves.toEqual([{ productId: '42', quantity: 3 }]);
    expect(prisma.cart.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-uuid' } }),
    );
  });
});

describe('PrismaCartStore.merge (SCRUM-17)', () => {
  const USER = 'user:user-uuid';
  const sqlOf = (call: unknown[]) => (call[0] as TemplateStringsArray).join('?');

  it('locks the existing guest cart, then the customer cart, and empties the guest cart in the same transaction', async () => {
    const { prisma, tx, service } = fakePrisma();
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: 7n }])
      .mockResolvedValueOnce([{ id: 8n }]);
    tx.cartItem.findMany
      .mockResolvedValueOnce([{ productId: 3n, quantity: 2 }])
      .mockResolvedValueOnce([]);
    tx.product.findMany.mockResolvedValue([{ id: 3n, stockQuantity: 5 }]);
    const change = vi.fn(() => [{ productId: '3', quantity: 2 }]);

    await new PrismaCartStore(service).merge(GUEST, USER, change);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(sqlOf(tx.$queryRaw.mock.calls[0])).toMatch(
      /SELECT id FROM public\.carts WHERE guest_token = \?\s*FOR UPDATE/,
    );
    expect(sqlOf(tx.$queryRaw.mock.calls[0])).not.toContain('INSERT');
    expect(sqlOf(tx.$queryRaw.mock.calls[1])).toContain('user_id');
    expect(change).toHaveBeenCalledWith(
      [{ productId: '3', quantity: 2 }],
      [],
      new Map([['3', 5]]),
    );
    expect(tx.cartItem.deleteMany).toHaveBeenCalledWith({
      where: { cartId: 8n },
    });
    expect(tx.cartItem.deleteMany).toHaveBeenCalledWith({
      where: { cartId: 7n },
    });
  });

  it('reads the stock of every guest product in one query on the transaction', async () => {
    const { prisma, tx, service } = fakePrisma();
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: 7n }])
      .mockResolvedValueOnce([{ id: 8n }]);
    tx.cartItem.findMany
      .mockResolvedValueOnce([
        { productId: 3n, quantity: 1 },
        { productId: 9n, quantity: 2 },
      ])
      .mockResolvedValueOnce([]);
    tx.product.findMany.mockResolvedValue([{ id: 3n, stockQuantity: 4 }]);
    const change = vi.fn(() => []);

    await new PrismaCartStore(service).merge(GUEST, USER, change);

    expect(tx.product.findMany).toHaveBeenCalledTimes(1);
    expect(tx.product.findMany).toHaveBeenCalledWith({
      where: { id: { in: [3n, 9n] }, isActive: true },
      select: { id: true, stockQuantity: true, variants: PRODUCT_SIZES_SELECT },
    });
    // The outer client is never used while the cart rows are locked.
    expect(prisma.product.findFirst).not.toHaveBeenCalled();
    // Product 9 is missing or inactive, so it has no stock entry and is dropped.
    expect(change).toHaveBeenCalledWith(
      expect.any(Array),
      [],
      new Map([['3', 4]]),
    );
  });

  it('preserves unsized guest lines for active products that gained stocked sizes', async () => {
    const { tx, service } = fakePrisma();
    tx.$queryRaw
      .mockResolvedValueOnce([{ id: 7n }])
      .mockResolvedValueOnce([{ id: 8n }]);
    tx.cartItem.findMany
      .mockResolvedValueOnce([
        { productId: 3n, quantity: 2 },
        { productId: 4n, quantity: 1 },
      ])
      .mockResolvedValueOnce([]);
    tx.product.findMany.mockResolvedValue([
      {
        id: 3n,
        stockQuantity: 1,
        variants: [{ id: 30n, size: '42', stockQuantity: 1 }],
      },
      {
        id: 4n,
        stockQuantity: 0,
        variants: [{ id: 40n, size: 'M', stockQuantity: 0 }],
      },
    ]);
    const change = vi.fn(() => [{ productId: '3', quantity: 2 }]);

    await new PrismaCartStore(service).merge(GUEST, USER, change);

    expect(change).toHaveBeenCalledWith(
      expect.any(Array),
      [],
      new Map([
        ['3', 99],
        ['4', 0],
      ]),
    );
  });

  it('inserts, locks and writes nothing when there is no guest cart', async () => {
    const { prisma, tx, service } = fakePrisma();
    tx.$queryRaw.mockResolvedValueOnce([]);
    tx.cart.findUnique.mockResolvedValue({
      items: [{ productId: 5n, quantity: 1 }],
    });
    const change = vi.fn(() => []);

    await expect(
      new PrismaCartStore(service).merge(GUEST, USER, change),
    ).resolves.toEqual([{ productId: '5', quantity: 1 }]);

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(sqlOf(tx.$queryRaw.mock.calls[0])).toContain('FOR UPDATE');
    expect(sqlOf(tx.$queryRaw.mock.calls[0])).not.toContain('INSERT');
    expect(tx.cart.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-uuid' } }),
    );
    expect(prisma.cart.findUnique).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
    expect(tx.product.findMany).not.toHaveBeenCalled();
    expect(tx.cartItem.deleteMany).not.toHaveBeenCalled();
    expect(tx.cartItem.createMany).not.toHaveBeenCalled();
  });

  it('returns an empty list when neither cart exists', async () => {
    const { tx, service } = fakePrisma();
    tx.$queryRaw.mockResolvedValueOnce([]);

    await expect(
      new PrismaCartStore(service).merge(GUEST, USER, vi.fn(() => [])),
    ).resolves.toEqual([]);
  });

  it('does not lock or create the customer cart when the guest cart is empty', async () => {
    const { tx, service } = fakePrisma();
    tx.$queryRaw.mockResolvedValueOnce([{ id: 7n }]);
    tx.cartItem.findMany.mockResolvedValueOnce([]);
    const change = vi.fn(() => []);

    await new PrismaCartStore(service).merge(GUEST, USER, change);

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(change).not.toHaveBeenCalled();
    expect(tx.cartItem.deleteMany).not.toHaveBeenCalled();
    expect(tx.cartItem.createMany).not.toHaveBeenCalled();
  });
});

describe('PrismaCartStore.update', () => {
  it('creates or locks the cart and replaces its items inside one transaction', async () => {
    const { prisma, tx, service } = fakePrisma();
    tx.cartItem.findMany.mockResolvedValue([{ productId: 3n, quantity: 1 }]);
    const change = vi.fn(() => [
      { productId: '3', quantity: 2 },
      { productId: '9', quantity: 1 },
    ]);

    const result = await new PrismaCartStore(service).update(GUEST, change);

    expect(prisma.$transaction).toHaveBeenCalledOnce();
    const [sql, ...values] = tx.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(sql.join('?')).toMatch(
      /INSERT INTO public\.carts \(guest_token\)[\s\S]*ON CONFLICT \(guest_token\) DO UPDATE/,
    );
    expect(values).toEqual(['3f2b8c1e-5d4a-4f6b-9a7c-1e2d3c4b5a69']);
    expect(change).toHaveBeenCalledWith([{ productId: '3', quantity: 1 }]);
    expect(tx.cartItem.deleteMany).toHaveBeenCalledWith({
      where: { cartId: 7n },
    });
    expect(tx.cartItem.createMany).toHaveBeenCalledWith({
      data: [
        { cartId: 7n, productId: 3n, quantity: 2 },
        { cartId: 7n, productId: 9n, quantity: 1 },
      ],
    });
    expect(result).toEqual([
      { productId: '3', quantity: 2 },
      { productId: '9', quantity: 1 },
    ]);
  });

  it('locks a signed-in customer’s cart by user id', async () => {
    const { tx, service } = fakePrisma();

    await new PrismaCartStore(service).update('user:user-1', (items) => items);

    const [sql, ...values] = tx.$queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(sql.join('?')).toMatch(
      /VALUES \(\?::uuid\)[\s\S]*ON CONFLICT \(user_id\) DO UPDATE/,
    );
    expect(values).toEqual(['user-1']);
  });

  it('empties the stored cart without inserting rows when the change empties it', async () => {
    const { tx, service } = fakePrisma();

    await new PrismaCartStore(service).update(GUEST, () => []);

    expect(tx.cartItem.deleteMany).toHaveBeenCalled();
    expect(tx.cartItem.createMany).not.toHaveBeenCalled();
  });

  it('writes nothing when the change is rejected', async () => {
    const { tx, service } = fakePrisma();

    await expect(
      new PrismaCartStore(service).update(GUEST, () => {
        throw new Error('Only 5 left in stock.');
      }),
    ).rejects.toThrow('Only 5 left in stock.');
    expect(tx.cartItem.deleteMany).not.toHaveBeenCalled();
    expect(tx.cartItem.createMany).not.toHaveBeenCalled();
  });
});

describe('PrismaProductLookup', () => {
  it.each(['shoe-1', 'abc', '0', '-1', '', '9'.repeat(19)])(
    'returns null for the invalid id "%s" without querying the database',
    async (id) => {
      const { prisma, service } = fakePrisma();

      await expect(
        new PrismaProductLookup(service).findById(id),
      ).resolves.toBeNull();
      expect(prisma.product.findFirst).not.toHaveBeenCalled();
    },
  );

  it('returns the stock of an active product', async () => {
    const { prisma, service } = fakePrisma();
    prisma.product.findFirst.mockResolvedValue({ id: 42n, stockQuantity: 5 });

    await expect(
      new PrismaProductLookup(service).findById('42'),
    ).resolves.toEqual({ id: '42', stock: 5 });
    expect(prisma.product.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 42n, isActive: true } }),
    );
  });

  it('looks up the largest BIGINT id, like the product page does', async () => {
    const { prisma, service } = fakePrisma();
    prisma.product.findFirst.mockResolvedValue(null);

    await new PrismaProductLookup(service).findById('9223372036854775807');
    expect(prisma.product.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 9223372036854775807n, isActive: true },
      }),
    );
  });

  it('returns null when the product does not exist or is inactive', async () => {
    const { prisma, service } = fakePrisma();
    prisma.product.findFirst.mockResolvedValue(null);

    await expect(
      new PrismaProductLookup(service).findById('99'),
    ).resolves.toBeNull();
  });
});
