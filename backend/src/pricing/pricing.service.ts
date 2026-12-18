import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  applyDiscount,
  type DecimalLike,
  roundToCents,
  toNumber,
} from '../common/money.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** One product as the sales manager's price list shows it. Amounts are in dollars. */
export interface PricingRow {
  id: string;
  name: string;
  model: string;
  category: string;
  stock: number;
  isActive: boolean;
  price: number;
  discountRate: number;
  /** What the customer pays, rounded the same way as the catalogue and the wishlist notice. */
  salePrice: number;
  cost: number | null;
}

export interface PricingChange {
  price?: number;
  discountRate?: number;
}

const PRICING_SELECT = {
  id: true,
  name: true,
  model: true,
  stockQuantity: true,
  isActive: true,
  price: true,
  discountRate: true,
  cost: true,
  category: { select: { name: true } },
} as const;

const BY_NAME = [{ name: 'asc' }, { id: 'asc' }] as const;

interface PricingRecord {
  id: bigint;
  name: string;
  model: string;
  stockQuantity: number;
  isActive: boolean;
  price: DecimalLike;
  discountRate: DecimalLike;
  cost: DecimalLike | null;
  category: { name: string };
}

export function toPricingRow(row: PricingRecord): PricingRow {
  const price = roundToCents(toNumber(row.price));
  const discountRate = toNumber(row.discountRate);
  return {
    id: row.id.toString(),
    name: row.name,
    model: row.model,
    category: row.category.name,
    stock: row.stockQuantity,
    isActive: row.isActive,
    price,
    discountRate,
    salePrice: applyDiscount(price, discountRate),
    cost: row.cost === null ? null : roundToCents(toNumber(row.cost)),
  };
}

/** The validator has already checked the range and the two decimals. */
const cents = (value: number) => value.toFixed(2);

/**
 * SCRUM-38. The sales manager sets list prices and discount rates. Customers who saved a product
 * are notified by the products_notify_wishlist_discount trigger in the same transaction.
 */
@Injectable()
export class PricingService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async list(): Promise<PricingRow[]> {
    const rows = await this.prisma.product.findMany({
      select: PRICING_SELECT,
      orderBy: [...BY_NAME],
    });
    return rows.map(toPricingRow);
  }

  async update(id: bigint, change: PricingChange): Promise<PricingRow> {
    const data: { price?: string; discountRate?: string } = {};
    if (change.price !== undefined) data.price = cents(change.price);
    if (change.discountRate !== undefined) {
      data.discountRate = cents(change.discountRate);
    }
    if (Object.keys(data).length === 0) {
      throw new BadRequestException('Send a price, a discount rate or both.');
    }
    const [row] = await this.write([id], data);
    return row;
  }

  async applyDiscount(ids: bigint[], discountRate: number) {
    return this.write(ids, { discountRate: cents(discountRate) });
  }

  /** All or nothing: an id that does not exist rolls back every change, notices included. */
  private write(
    ids: bigint[],
    data: { price?: string; discountRate?: string },
  ): Promise<PricingRow[]> {
    const unique = [...new Set(ids)];
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.product.updateMany({
        where: { id: { in: unique } },
        data,
      });
      if (count !== unique.length) {
        throw new NotFoundException(
          unique.length === 1
            ? 'Product not found.'
            : 'One or more products were not found. Nothing was changed.',
        );
      }
      const rows = await tx.product.findMany({
        where: { id: { in: unique } },
        select: PRICING_SELECT,
        orderBy: [...BY_NAME],
      });
      return rows.map(toPricingRow);
    });
  }
}
