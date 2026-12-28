import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  isDuplicateCategory,
  normalizeCategoryName,
  validateCategoryName,
} from '../catalogue/catalogue.rules.js';
import { catalogueId, parseId } from '../common/id.js';
import { roundToCents, toNumber } from '../common/money.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toProductSizes } from '../products/product-detail.mapper.js';
import { PRODUCT_SIZES_SELECT } from '../products/product.select.js';
import { minimumStockFor, slugFromCategoryName } from './catalogue-admin.rules.js';
import type {
  CreateCategoryDto,
  CreateProductDto,
} from './catalogue-admin.dto.js';
import type { StaffCategory, StaffProduct } from './catalogue-admin.types.js';

const MAX_STOCK_COLUMN = 2_147_483_647;
const sizedVariant = { size: { not: null } } as const;

const staffProductSelect = {
  id: true,
  sku: true,
  name: true,
  model: true,
  serialNumber: true,
  description: true,
  categoryId: true,
  category: { select: { name: true } },
  price: true,
  cost: true,
  stockQuantity: true,
  variants: PRODUCT_SIZES_SELECT,
  warrantyStatus: true,
  warrantyTerm: true,
  distributor: true,
  imageUrl: true,
  isActive: true,
} as const;

type StaffProductRow = {
  id: bigint;
  sku: string;
  name: string;
  model: string;
  serialNumber: string;
  description: string;
  categoryId: bigint;
  category: { name: string };
  price: { toString(): string };
  cost: { toString(): string } | null;
  stockQuantity: number;
  variants?: { id: bigint; size: string | null; stockQuantity: number }[];
  warrantyStatus: StaffProduct['warrantyStatus'];
  warrantyTerm: string;
  distributor: string;
  imageUrl: string | null;
  isActive: boolean;
};

export function toStaffProduct(row: StaffProductRow): StaffProduct {
  const sizes = toProductSizes(row.variants);
  return {
    id: catalogueId(row.id),
    sku: row.sku,
    name: row.name,
    model: row.model,
    serialNumber: row.serialNumber,
    description: row.description,
    categoryId: catalogueId(row.categoryId),
    categoryName: row.category.name,
    price: roundToCents(toNumber(row.price)),
    cost: row.cost === null ? null : roundToCents(toNumber(row.cost)),
    stock: row.stockQuantity,
    ...(sizes.length ? { sizes } : {}),
    warrantyStatus: row.warrantyStatus,
    warrantyTerm: row.warrantyTerm,
    distributor: row.distributor,
    imageUrl: row.imageUrl,
    isActive: row.isActive,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === 'P2002'
  );
}

/**
 * SCRUM-36 and SCRUM-37. The product manager's catalogue: adding and archiving products and
 * categories, and changing stock. Nothing is deleted, so orders, reviews and invoices keep
 * pointing at real rows; archived products and categories simply leave the shop.
 */
@Injectable()
export class CatalogueAdminService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Every product, active ones first, then by name. */
  async listProducts(): Promise<StaffProduct[]> {
    const rows = await this.prisma.product.findMany({
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      select: staffProductSelect,
    });
    return rows.map(toStaffProduct);
  }

  /**
   * Adds a product to an active category. The category row is locked for share, so it cannot be
   * archived while the product is being added to it (archiving locks it for update).
   */
  async createProduct(input: CreateProductDto): Promise<StaffProduct> {
    const categoryId = parseId(input.categoryId, 'category id');
    await this.assertNewIdentifiers(input.sku, input.serialNumber);

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const [category] = await tx.$queryRaw<{ is_active: boolean }[]>`
            SELECT is_active FROM public.categories WHERE id = ${categoryId} FOR SHARE`;
          if (!category) throw new NotFoundException('Category not found.');
          if (!category.is_active) {
            throw new ConflictException(
              'This category is archived. Choose an active category.',
            );
          }

          const row = await tx.product.create({
            data: {
              sku: input.sku,
              name: input.name,
              model: input.model,
              serialNumber: input.serialNumber,
              description: input.description,
              categoryId,
              stockQuantity: input.stock,
              price: input.price,
              cost: input.cost ?? null,
              warrantyStatus: input.warrantyStatus,
              ...(input.warrantyTerm
                ? { warrantyTerm: input.warrantyTerm }
                : {}),
              distributor: input.distributor,
              imageUrl: input.imageUrl ?? null,
            },
            select: staffProductSelect,
          });
          return toStaffProduct(row);
        },
        { maxWait: 10_000, timeout: 15_000 },
      );
    } catch (error) {
      // Another manager added the same ID or serial number at the same moment.
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'A product with this product ID or serial number already exists.',
        );
      }
      throw error;
    }
  }

  /** Removes a product from the shop. Archiving an archived product changes nothing. */
  async archiveProduct(id: bigint): Promise<StaffProduct> {
    const { count } = await this.prisma.product.updateMany({
      where: { id },
      data: { isActive: false },
    });
    if (count === 0) throw new NotFoundException('Product not found.');
    return this.getProduct(id);
  }

  /**
   * Changes aggregate stock on active products without a sized variant. The guards are part of
   * the update so competing stock changes and checkout cannot push the result out of range.
   */
  async changeStock(id: bigint, change: number): Promise<StaffProduct> {
    const { count } = await this.prisma.product.updateMany({
      where: {
        id,
        isActive: true,
        variants: { none: sizedVariant },
        stockQuantity: {
          gte: minimumStockFor(change),
          lte: MAX_STOCK_COLUMN - Math.max(0, change),
        },
      },
      data: { stockQuantity: { increment: change } },
    });
    if (count === 0) {
      const product = await this.prisma.product.findUnique({
        where: { id },
        select: {
          stockQuantity: true,
          isActive: true,
          variants: { where: sizedVariant, take: 1, select: { id: true } },
        },
      });
      if (!product) throw new NotFoundException('Product not found.');
      if (!product.isActive) {
        throw new ConflictException('This product is archived.');
      }
      if (product.variants.length > 0) {
        throw new ConflictException('Aggregate stock cannot be changed for a product with sized variants.');
      }
      if (change > 0) {
        throw new ConflictException('This change would exceed the maximum stock.');
      }
      throw new ConflictException(
        `Stock cannot go below 0. There ${product.stockQuantity === 1 ? 'is' : 'are'} only ${product.stockQuantity} in stock.`,
      );
    }
    return this.getProduct(id);
  }

  /** Every category, active ones first, in shop order. */
  async listCategories(): Promise<StaffCategory[]> {
    const rows = await this.prisma.category.findMany({
      orderBy: [{ isActive: 'desc' }, { displayOrder: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        isActive: true,
        _count: { select: { products: { where: { isActive: true } } } },
      },
    });
    return rows.map((row) => ({
      id: catalogueId(row.id),
      name: row.name,
      slug: row.slug,
      description: row.description,
      isActive: row.isActive,
      activeProductCount: row._count.products,
    }));
  }

  /** Adds a category at the end of the shop's list. Names are unique regardless of letter case. */
  async createCategory(input: CreateCategoryDto): Promise<StaffCategory> {
    const problem = validateCategoryName(input.name);
    if (problem) throw new BadRequestException(problem);
    const name = normalizeCategoryName(input.name);
    const slug = slugFromCategoryName(name);
    if (!slug) {
      throw new BadRequestException(
        'Category name must contain at least one letter or digit.',
      );
    }

    const existing = await this.prisma.category.findMany({
      select: { name: true, slug: true },
    });
    if (
      isDuplicateCategory(
        existing.map((category) => category.name),
        name,
      ) ||
      existing.some((category) => category.slug === slug)
    ) {
      throw new ConflictException('A category with this name already exists.');
    }

    const last = await this.prisma.category.aggregate({
      _max: { displayOrder: true },
    });
    try {
      const row = await this.prisma.category.create({
        data: {
          name,
          slug,
          description: input.description ?? null,
          displayOrder: (last._max.displayOrder ?? 0) + 1,
        },
        select: {
          id: true,
          name: true,
          slug: true,
          description: true,
          isActive: true,
        },
      });
      return { ...row, id: catalogueId(row.id), activeProductCount: 0 };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('A category with this name already exists.');
      }
      throw error;
    }
  }

  /**
   * Removes a category from the shop. It must have no active products first, so no product is
   * left for sale in a category the shop no longer shows. The category row is locked for update,
   * which waits for any product being added to it right now.
   */
  async archiveCategory(id: bigint): Promise<StaffCategory> {
    return this.prisma.$transaction(
      async (tx) => {
        const [category] = await tx.$queryRaw<{ id: bigint }[]>`
          SELECT id FROM public.categories WHERE id = ${id} FOR UPDATE`;
        if (!category) throw new NotFoundException('Category not found.');

        const activeProducts = await tx.product.count({
          where: { categoryId: id, isActive: true },
        });
        if (activeProducts > 0) {
          throw new ConflictException(
            `This category still has ${activeProducts} active ${activeProducts === 1 ? 'product' : 'products'}. Archive them first.`,
          );
        }

        const row = await tx.category.update({
          where: { id },
          data: { isActive: false },
          select: {
            id: true,
            name: true,
            slug: true,
            description: true,
            isActive: true,
          },
        });
        return { ...row, id: catalogueId(row.id), activeProductCount: 0 };
      },
      { maxWait: 10_000, timeout: 15_000 },
    );
  }

  private async getProduct(id: bigint): Promise<StaffProduct> {
    const row = await this.prisma.product.findUnique({
      where: { id },
      select: staffProductSelect,
    });
    if (!row) throw new NotFoundException('Product not found.');
    return toStaffProduct(row);
  }

  /** Clear messages for the usual case; the unique indexes still catch two managers racing. */
  private async assertNewIdentifiers(sku: string, serialNumber: string) {
    const clash = await this.prisma.product.findFirst({
      where: { OR: [{ sku }, { serialNumber }] },
      select: { sku: true },
    });
    if (!clash) return;
    throw new ConflictException(
      clash.sku === sku
        ? 'A product with this product ID already exists.'
        : 'A product with this serial number already exists.',
    );
  }
}
