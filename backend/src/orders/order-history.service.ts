import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { toOrderHistoryItem } from './order-history.mapper.js';
import type { OrderHistoryItem } from './order-history.types.js';

/** Only what the order history page shows: the order, its lines and each product's photo. */
const orderHistorySelect = (userId: string) => ({
  id: true,
  orderNumber: true,
  status: true,
  totalAmount: true,
  createdAt: true,
  invoice: { select: { id: true } },
  deliveries: { select: { status: true } },
  // SCRUM-45. A rejected return's reason is the body of its refund notification.
  notifications: {
    where: { type: 'refund' },
    select: { title: true, body: true },
  },
  items: {
    orderBy: { id: 'asc' as const },
    select: {
      id: true,
      productId: true,
      productName: true,
      productModel: true,
      productImageUrl: true,
      productSize: true,
      quantity: true,
      unitListPrice: true,
      discountRate: true,
      unitPricePaid: true,
      lineTotal: true,
      product: {
        select: {
          reviews: {
            where: { userId },
            select: { rating: true, comment: true, commentStatus: true },
            take: 1,
          },
        },
      },
      deliveries: {
        where: { status: 'delivered' as const },
        select: { id: true },
        take: 1,
      },
      returnItems: {
        orderBy: { id: 'asc' as const },
        select: {
          quantity: true,
          unitPricePaid: true,
          refundAmount: true,
          returnRequest: {
            select: {
              id: true,
              returnNumber: true,
              status: true,
              refund: { select: { refundedAt: true } },
            },
          },
        },
      },
    },
  },
});

/** SCRUM-27. The orders a customer has placed, newest first. */
@Injectable()
export class OrderHistoryService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /**
   * Only the orders of `userId`. Another customer's orders are never returned. With `latest`,
   * only that many of the newest.
   */
  async listForUser(
    userId: string,
    latest?: number,
  ): Promise<OrderHistoryItem[]> {
    const rows = await this.prisma.order.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(latest === undefined ? {} : { take: latest }),
      select: orderHistorySelect(userId),
    });
    const now = new Date();
    return rows.map((row) => toOrderHistoryItem(row, now));
  }
}
