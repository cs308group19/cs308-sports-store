import { Inject, Injectable } from '@nestjs/common';
import { applyDiscount, toNumber } from '../common/money.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ProductImageVariants } from '../products/product-detail.types.js';
import { cartOwnerWhere } from './cart.owner.js';

/** One cart line as the cart and checkout pages show it (frontend CartViewItem). */
export interface CartLineResponse {
  productId: string;
  name: string;
  model: string;
  listPrice: number;
  discountRate: number;
  /** The price the customer pays: the list price after the product's discount. */
  price: number;
  imageUrl: string | null;
  imageVariants?: ProductImageVariants;
  stock: number;
  quantity: number;
  /** price × quantity. */
  lineTotal: number;
}

/** GET /api/cart, GET /api/me/cart and the answer to every cart change. */
export interface CartResponse {
  items: CartLineResponse[];
  /** Sum of the line totals, before delivery and tax. */
  total: number;
}

const toCents = (amount: number) => Math.round(amount * 100);

/**
 * SCRUM-16 and SCRUM-17. Reads a cart with the name, discounted price, image and stock of each
 * product, the total of each line and of the whole cart. Totals are added up in cents.
 */
@Injectable()
export class CartViewService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async view(ownerKey: string): Promise<CartResponse> {
    const where = cartOwnerWhere(ownerKey);
    const cart = await this.prisma.cart.findUnique({
      where,
      select: {
        items: {
          orderBy: { id: 'asc' },
          select: {
            quantity: true,
            product: {
              select: {
                id: true,
                name: true,
                model: true,
                price: true,
                discountRate: true,
                imageUrl: true,
                images: {
                  where: { isPrimary: true },
                  take: 1,
                  select: { thumbUrl: true, cardUrl: true, fullUrl: true },
                },
                stockQuantity: true,
                isActive: true,
              },
            },
          },
        },
      },
    });

    const items = (cart?.items ?? [])
      // A product a manager removed from the store is no longer for sale.
      .filter((item) => item.product.isActive)
      .map(({ product, quantity }) => {
        const listPrice = toNumber(product.price);
        const discountRate = toNumber(product.discountRate);
        const price = applyDiscount(listPrice, discountRate);
        const primary = product.images?.[0] ?? null;
        return {
          productId: product.id.toString(),
          name: product.name,
          model: product.model,
          listPrice,
          discountRate,
          price,
          imageUrl: primary?.fullUrl ?? product.imageUrl,
          ...(primary
            ? {
                imageVariants: {
                  thumb: primary.thumbUrl,
                  card: primary.cardUrl,
                  full: primary.fullUrl,
                },
              }
            : {}),
          stock: product.stockQuantity,
          quantity,
          lineTotal: (toCents(price) * quantity) / 100,
        };
      });
    const totalCents = items.reduce(
      (sum, item) => sum + toCents(item.lineTotal),
      0,
    );
    return { items, total: totalCents / 100 };
  }
}
