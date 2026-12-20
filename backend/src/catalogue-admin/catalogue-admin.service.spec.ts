import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { CreateProductDto } from './catalogue-admin.dto.js';
import { CatalogueAdminService } from './catalogue-admin.service.js';

const productRow = (overrides: Record<string, unknown> = {}) => ({
  id: 7n,
  sku: 'RLY-P-0009',
  name: 'Trail Runner',
  model: 'TR-25',
  serialNumber: 'R-90872',
  description: 'Grippy outsole.',
  categoryId: 3n,
  category: { name: 'Running' },
  price: '129.90',
  cost: null,
  stockQuantity: 12,
  warrantyStatus: 'active',
  warrantyTerm: '24 months',
  distributor: 'Rally Sports',
  imageUrl: null,
  isActive: true,
  variants: [],
  ...overrides,
});

const input = {
  sku: 'RLY-P-0009',
  name: 'Trail Runner',
  model: 'TR-25',
  serialNumber: 'R-90872',
  description: 'Grippy outsole.',
  categoryId: '3',
  stock: 12,
  price: 129.9,
  warrantyStatus: 'active',
  distributor: 'Rally Sports',
} satisfies CreateProductDto;

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ is_active: true, id: 3n }]),
    product: {
      create: vi.fn().mockResolvedValue(productRow()),
      count: vi.fn().mockResolvedValue(0),
    },
    category: {
      update: vi.fn().mockResolvedValue({
        id: 3n,
        name: 'Running',
        slug: 'running',
        description: null,
        isActive: false,
      }),
    },
  };
  const prisma = {
    $transaction: vi.fn((work: (client: typeof tx) => unknown) => work(tx)),
    product: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      findUnique: vi.fn().mockResolvedValue(productRow()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    category: {
      findMany: vi.fn().mockResolvedValue([]),
      aggregate: vi.fn().mockResolvedValue({ _max: { displayOrder: 4 } }),
      create: vi.fn((args: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: 9n,
          name: args.data.name,
          slug: args.data.slug,
          description: args.data.description,
          isActive: true,
        }),
      ),
    },
  };
  return { prisma, tx, service: new CatalogueAdminService(prisma as never) };
}

describe('CatalogueAdminService products (SCRUM-36)', () => {
  it('adds a product with every property and no cost', async () => {
    const { tx, service } = setup();

    await expect(service.createProduct(input)).resolves.toMatchObject({
      id: 7,
      sku: 'RLY-P-0009',
      categoryName: 'Running',
      price: 129.9,
      cost: null,
      stock: 12,
      isActive: true,
    });
    expect(tx.product.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          categoryId: 3n,
          stockQuantity: 12,
          price: 129.9,
          cost: null,
          imageUrl: null,
        }),
      }),
    );
    // No warranty term was given, so the database default (24 months) applies.
    expect(tx.product.create.mock.calls[0][0].data).not.toHaveProperty(
      'warrantyTerm',
    );
  });

  it('stores the cost when one is given', async () => {
    const { tx, service } = setup();
    tx.product.create.mockResolvedValue(productRow({ cost: '64.95' }));

    await expect(
      service.createProduct({ ...input, cost: 64.95 }),
    ).resolves.toMatchObject({ cost: 64.95 });
    expect(tx.product.create.mock.calls[0][0].data.cost).toBe(64.95);
  });

  it('locks the category for share while the product is added', async () => {
    const { tx, service } = setup();
    await service.createProduct(input);
    expect((tx.$queryRaw.mock.calls[0][0] as string[]).join('?')).toMatch(
      /FROM public\.categories WHERE id = \?\s*FOR SHARE/,
    );
  });

  it('refuses a category that does not exist', async () => {
    const { tx, service } = setup();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(service.createProduct(input)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.product.create).not.toHaveBeenCalled();
  });

  it('refuses an archived category', async () => {
    const { tx, service } = setup();
    tx.$queryRaw.mockResolvedValue([{ is_active: false }]);
    await expect(service.createProduct(input)).rejects.toThrow(
      'This category is archived. Choose an active category.',
    );
    expect(tx.product.create).not.toHaveBeenCalled();
  });

  it.each([
    [{ sku: 'RLY-P-0009' }, 'A product with this product ID already exists.'],
    [{ sku: 'OTHER' }, 'A product with this serial number already exists.'],
  ])('refuses a duplicate %o', async (clash, message) => {
    const { prisma, service } = setup();
    prisma.product.findFirst.mockResolvedValue(clash);
    await expect(service.createProduct(input)).rejects.toThrow(message);
  });

  it('turns a race on the unique indexes into a 409', async () => {
    const { tx, service } = setup();
    tx.product.create.mockRejectedValue({ code: 'P2002' });
    await expect(service.createProduct(input)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('archives a product instead of deleting it', async () => {
    const { prisma, service } = setup();
    prisma.product.findUnique.mockResolvedValue(productRow({ isActive: false }));

    await expect(service.archiveProduct(7n)).resolves.toMatchObject({
      id: 7,
      isActive: false,
    });
    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { id: 7n },
      data: { isActive: false },
    });
  });

  it('answers 404 when archiving a product that does not exist', async () => {
    const { prisma, service } = setup();
    prisma.product.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archiveProduct(99n)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('CatalogueAdminService stock (SCRUM-37)', () => {
  it('adds stock in one conditional update', async () => {
    const { prisma, service } = setup();
    prisma.product.findUnique.mockResolvedValue(productRow({ stockQuantity: 17 }));

    await expect(service.changeStock(7n, 5)).resolves.toMatchObject({
      stock: 17,
    });
    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: {
        id: 7n,
        isActive: true,
        variants: { none: { size: { not: null } } },
        stockQuantity: { gte: 0, lte: 2_147_483_642 },
      },
      data: { stockQuantity: { increment: 5 } },
    });
  });

  it('takes stock away only when there is enough', async () => {
    const { prisma, service } = setup();
    await service.changeStock(7n, -3);
    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: {
        id: 7n,
        isActive: true,
        variants: { none: { size: { not: null } } },
        stockQuantity: { gte: 3, lte: 2_147_483_647 },
      },
      data: { stockQuantity: { increment: -3 } },
    });
  });

  it('never goes below 0 and says how many are left', async () => {
    const { prisma, service } = setup();
    prisma.product.updateMany.mockResolvedValue({ count: 0 });
    prisma.product.findUnique.mockResolvedValue(productRow({ stockQuantity: 2 }));

    await expect(service.changeStock(7n, -3)).rejects.toThrow(
      'Stock cannot go below 0. There are only 2 in stock.',
    );
  });

  it('answers 404 for a product that does not exist', async () => {
    const { prisma, service } = setup();
    prisma.product.updateMany.mockResolvedValue({ count: 0 });
    prisma.product.findUnique.mockResolvedValue(null);
    await expect(service.changeStock(99n, 1)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('CatalogueAdminService categories (SCRUM-36)', () => {
  it('adds a category at the end with a slug made from its name', async () => {
    const { prisma, service } = setup();

    await expect(
      service.createCategory({ name: '  Gym   & Fitness ' }),
    ).resolves.toEqual({
      id: 9,
      name: 'Gym & Fitness',
      slug: 'gym-fitness',
      description: null,
      isActive: true,
      activeProductCount: 0,
    });
    expect(prisma.category.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          name: 'Gym & Fitness',
          slug: 'gym-fitness',
          description: null,
          displayOrder: 5,
        },
      }),
    );
  });

  it.each([
    [{ name: 'running', slug: 'running' }, 'Running'],
    [{ name: 'Gym-Fitness', slug: 'gym-fitness' }, 'Gym Fitness'],
  ])('refuses a name that clashes with %o', async (existing, name) => {
    const { prisma, service } = setup();
    prisma.category.findMany.mockResolvedValue([existing]);
    await expect(service.createCategory({ name })).rejects.toThrow(
      'A category with this name already exists.',
    );
    expect(prisma.category.create).not.toHaveBeenCalled();
  });

  it.each(['A', '& !'])('refuses the name %j', async (name) => {
    const { service } = setup();
    await expect(service.createCategory({ name })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('archives a category with no active products, under a row lock', async () => {
    const { tx, service } = setup();

    await expect(service.archiveCategory(3n)).resolves.toMatchObject({
      id: 3,
      isActive: false,
    });
    expect((tx.$queryRaw.mock.calls[0][0] as string[]).join('?')).toContain(
      'FOR UPDATE',
    );
    expect(tx.product.count).toHaveBeenCalledWith({
      where: { categoryId: 3n, isActive: true },
    });
  });

  it('refuses to archive a category that still has active products', async () => {
    const { tx, service } = setup();
    tx.product.count.mockResolvedValue(2);

    await expect(service.archiveCategory(3n)).rejects.toThrow(
      'This category still has 2 active products. Archive them first.',
    );
    expect(tx.category.update).not.toHaveBeenCalled();
  });

  it('answers 404 for a category that does not exist', async () => {
    const { tx, service } = setup();
    tx.$queryRaw.mockResolvedValue([]);
    await expect(service.archiveCategory(99n)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('lists archived categories after the active ones', async () => {
    const { prisma, service } = setup();
    prisma.category.findMany.mockResolvedValue([
      {
        id: 2n,
        name: 'Running',
        slug: 'running',
        description: null,
        isActive: true,
        _count: { products: 4 },
      },
    ]);

    await expect(service.listCategories()).resolves.toEqual([
      {
        id: 2,
        name: 'Running',
        slug: 'running',
        description: null,
        isActive: true,
        activeProductCount: 4,
      },
    ]);
    expect(prisma.category.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ isActive: 'desc' }, { displayOrder: 'asc' }, { name: 'asc' }],
      }),
    );
  });
});
