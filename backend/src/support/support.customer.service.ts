import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { userOwnerKey } from '../cart/cart.owner.js';
import { CartViewService } from '../cart/cart.view.js';
import { catalogueId } from '../common/id.js';
import { applyDiscount, toNumber } from '../common/money.js';
import { OrderHistoryService } from '../orders/order-history.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { requestNotFound } from './support.repository.js';
import type { CustomerDetails } from './support.types.js';

export const LATEST_ORDERS = 5;
export const NOT_A_CUSTOMER = 'This request is not from a signed-in customer.';

/**
 * SCRUM-50. The account behind a support request, for the agent's side panel. It is found from
 * the request, never from a customer id, so only customers who asked for support can be looked
 * up. No addresses, tax ids, invoices or payment data.
 */
@Injectable()
export class SupportCustomerService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CartViewService) private readonly carts: CartViewService,
    @Inject(OrderHistoryService) private readonly orders: OrderHistoryService,
  ) {}

  async forRequest(conversationId: bigint): Promise<CustomerDetails> {
    const request = await this.prisma.supportConversation.findUnique({
      where: { id: conversationId },
      select: {
        customerId: true,
        customer: {
          select: { fullName: true, email: true, createdAt: true },
        },
      },
    });
    if (!request) throw requestNotFound();
    const { customerId, customer } = request;
    if (!customerId || !customer) {
      throw new NotFoundException(NOT_A_CUSTOMER);
    }

    const [cart, orders, wishlist] = await Promise.all([
      this.carts.view(userOwnerKey(customerId)),
      this.orders.listForUser(customerId, LATEST_ORDERS),
      this.wishlist(customerId),
    ]);
    // Each field is named here, so nothing else a service returns can slip through.
    return {
      name: customer.fullName,
      email: customer.email,
      memberSince: customer.createdAt.toISOString(),
      cart: {
        items: cart.items.map((item) => ({
          productId: item.productId,
          name: item.name,
          ...(item.size ? { size: item.size } : {}),
          quantity: item.quantity,
          price: item.price,
          lineTotal: item.lineTotal,
        })),
        total: cart.total,
      },
      orders: orders.map((order) => ({
        id: order.id,
        orderNumber: order.orderNumber,
        placedAt: order.placedAt,
        status: order.status,
        total: order.total,
        items: order.items.map((item) => ({
          name: item.name,
          ...(item.size ? { size: item.size } : {}),
          quantity: item.quantity,
        })),
      })),
      wishlist,
    };
  }

  /** The saved products that are still for sale, the newest first. */
  private async wishlist(userId: string) {
    const rows = await this.prisma.wishlistItem.findMany({
      where: { userId, product: { isActive: true } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        product: {
          select: {
            id: true,
            name: true,
            price: true,
            discountRate: true,
            stockQuantity: true,
          },
        },
      },
    });
    return rows.map(({ product }) => ({
      productId: catalogueId(product.id),
      name: product.name,
      price: applyDiscount(
        toNumber(product.price),
        toNumber(product.discountRate),
      ),
      inStock: product.stockQuantity > 0,
    }));
  }
}
