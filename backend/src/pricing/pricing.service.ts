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
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  type WishlistDiscountEmail,
  WishlistDiscountMailer,
} from './wishlist-discount.mailer.js';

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
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(WishlistDiscountMailer)
    private readonly mailer: WishlistDiscountMailer,
  ) {}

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
  private async write(
    ids: bigint[],
    data: { price?: string; discountRate?: string },
  ): Promise<PricingRow[]> {
    const unique = [...new Set(ids)].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    if (unique.length === 0) return [];
    const notFoundMessage =
      unique.length === 1
        ? 'Product not found.'
        : 'One or more products were not found. Nothing was changed.';
    const { rows, notices } = await this.prisma.$transaction(
      async (tx) => {
        // Lock target products in ascending id order before updating so bulk pricing never
        // deadlocks with checkout, wishlist merges, stock restocks, or another concurrent discount.
        const locked = await tx.$queryRaw<{ id: bigint }[]>`
          SELECT id FROM public.products
          WHERE id IN (${Prisma.join(unique)})
          ORDER BY id FOR NO KEY UPDATE`;
        if (locked.length !== unique.length) {
          throw new NotFoundException(notFoundMessage);
        }
        const { count } = await tx.product.updateMany({
          where: { id: { in: unique } },
          data,
        });
        if (count !== unique.length) {
          throw new NotFoundException(notFoundMessage);
        }
        const rows = await tx.product.findMany({
          where: { id: { in: unique } },
          select: PRICING_SELECT,
          orderBy: [...BY_NAME],
        });
        // The trigger writes the new notices in this transaction. Neither a replay nor a
        // concurrently committed price edit can make this query pick up another transaction's rows.
        const notices = await tx.$queryRaw<WishlistDiscountEmail[]>`
          SELECT n.id, p.email, n.title, n.body
          FROM public.notifications n
          JOIN public.profiles p ON p.id = n.user_id
          WHERE n.type = 'discount' AND n.emailed_at IS NULL
            AND n.product_id IN (${Prisma.join(unique)})
            AND n.xmin = pg_current_xact_id()::xid
            AND n.created_at = transaction_timestamp()
          ORDER BY n.id`;
        return { rows: rows.map(toPricingRow), notices };
      },
      // Waiting for another transaction's product row locks counts towards the timeout.
      { maxWait: 10_000, timeout: 15_000 },
    );
    this.mailer.enqueue(notices);
    return rows;
  }
}
