import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { parseId } from '../common/id.js';
import { toCents } from '../common/money.js';
import { answerWriteConflictWith409 } from '../common/write-conflict.js';
import type { OrderStatus } from '../generated/prisma/enums.js';
import { formatInvoiceDate } from '../invoices/invoice.format.js';
import {
  isWithinReturnWindow,
  returnDeadline,
} from '../orders/return-window.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { findRejectionNotice } from './return-notices.js';
import {
  lineTaxShares,
  type RefundLine,
  refundCents,
} from './return-refund.js';
import { unitsLeftToReturn } from './return-rules.js';
import {
  type RejectionNotice,
  RETURN_SELECT,
  type ReturnRecord,
  toCustomerReturn,
} from './returns.mapper.js';
import type { CustomerReturn } from './returns.types.js';
import {
  findSuccessfulPayment,
  NO_PAYMENT_TO_RETURN,
} from './successful-payment.js';

/** What the customer asks for, after validation (CreateReturnDto). */
export interface ReturnRequestInput {
  items: Array<{ orderItemId: string; quantity: number }>;
  reason: string;
}

const ORDER_NOT_FOUND = 'Order not found.';
const ORDER_CANCELLED = 'This order was cancelled, so it cannot be returned.';

/**
 * Rejection reasons and their email times live in the refund notifications of the order (see
 * return-notices.ts).
 */
export async function withRejectionNotices(
  prisma: Pick<PrismaService, 'notification'>,
  records: ReturnRecord[],
): Promise<Array<{ record: ReturnRecord; rejection: RejectionNotice | null }>> {
  const orderIds = [...new Set(records.map(({ orderId }) => orderId))];
  const notices =
    orderIds.length === 0
      ? []
      : await prisma.notification.findMany({
          where: { orderId: { in: orderIds }, type: 'refund' },
          select: { title: true, body: true, emailedAt: true },
        });
  return records.map((record) => ({
    record,
    rejection: findRejectionNotice(record.returnNumber, notices),
  }));
}

/**
 * SCRUM-45. Course requirement 16: a customer picks already purchased products from the order
 * history, within 30 days of purchase and provided they were delivered, and asks for a refund. The
 * sales manager then evaluates the request (SCRUM-46).
 */
@Injectable()
export class ReturnRequestsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /**
   * POST /api/me/orders/:id/returns. One transaction with the order row locked, so two requests for
   * the same order at the same moment take turns and the second one sees what the first one took:
   * together they can never return more units than were bought.
   */
  async requestReturn(
    userId: string,
    orderId: bigint,
    input: ReturnRequestInput,
    now = new Date(),
  ): Promise<CustomerReturn> {
    const wanted = input.items.map((item) => ({
      orderItemId: parseId(item.orderItemId, 'order item id'),
      quantity: item.quantity,
    }));
    const returnNumber = `RET-${randomBytes(8).toString('hex').toUpperCase()}`;

    const id = await answerWriteConflictWith409(() =>
      this.prisma.$transaction(
        async (tx) => {
          const [lockedOrder] = await tx.$queryRaw<{ status: OrderStatus }[]>`
        SELECT status FROM public.orders WHERE id = ${orderId}::bigint FOR UPDATE`;
          if (!lockedOrder) throw new NotFoundException(ORDER_NOT_FOUND);

          const order = await tx.order.findUnique({
            where: { id: orderId },
            select: { userId: true, createdAt: true, taxAmount: true },
          });
          if (!order || order.userId !== userId) {
            throw new NotFoundException(ORDER_NOT_FOUND);
          }
          // Checked before the items, the window and the deliveries, so the customer is told the
          // real reason instead of "not delivered yet".
          if (lockedOrder.status === 'cancelled') {
            throw new ConflictException(ORDER_CANCELLED);
          }

          const lines = await tx.orderItem.findMany({
            where: { orderId },
            orderBy: { id: 'asc' },
            select: {
              id: true,
              productId: true,
              productName: true,
              quantity: true,
              unitPricePaid: true,
            },
          });
          const lineById = new Map(lines.map((line) => [line.id, line]));
          for (const { orderItemId } of wanted) {
            if (!lineById.has(orderItemId)) {
              throw new BadRequestException(
                `Item ${orderItemId} is not part of this order.`,
              );
            }
          }

          // The window is checked when the customer asks, not when the manager approves.
          if (!isWithinReturnWindow(order.createdAt, now)) {
            throw new ConflictException(
              `Returns for this order closed on ${formatInvoiceDate(
                returnDeadline(order.createdAt).toISOString(),
              )}.`,
            );
          }

          const deliveries = await tx.delivery.findMany({
            where: { orderId },
            select: { orderItemId: true, status: true },
          });
          const earlier = await this.earlierReturns(tx, orderId);

          const refundLines: RefundLine[] = lines.map((line) => ({
            id: line.id,
            quantity: line.quantity,
            unitPricePaidCents: toCents(line.unitPricePaid),
          }));
          const taxShares = lineTaxShares(
            refundLines,
            toCents(order.taxAmount),
          );

          const items = wanted.map(({ orderItemId, quantity }) => {
            const line = lineById.get(orderItemId)!;
            const delivered = deliveries.some(
              (delivery) =>
                delivery.orderItemId === orderItemId &&
                delivery.status === 'delivered',
            );
            if (!delivered) {
              throw new ConflictException(
                `${line.productName} has not been delivered yet, so it cannot be returned.`,
              );
            }
            const before = earlier.filter(
              (item) => item.orderItemId === orderItemId,
            );
            const left = unitsLeftToReturn(line.quantity, before);
            if (quantity > left) {
              throw new ConflictException(
                left === 0
                  ? `Every unit of ${line.productName} is already in a return request.`
                  : `You can return at most ${left} more of ${line.productName}.`,
              );
            }
            const refund = refundCents(
              refundLines.find((row) => row.id === orderItemId)!,
              taxShares.get(orderItemId) ?? 0,
              quantity,
              line.quantity - left,
              before.reduce((sum, item) => sum + item.refundCents, 0),
            );
            return {
              orderItemId,
              productId: line.productId,
              quantity,
              unitPricePaid: line.unitPricePaid,
              refundAmount: refund / 100,
            };
          });

          // Checked last: a refund is only possible if money was actually taken.
          if (!(await findSuccessfulPayment(tx, orderId))) {
            throw new ConflictException(NO_PAYMENT_TO_RETURN);
          }

          const created = await tx.returnRequest.create({
            data: {
              returnNumber,
              orderId,
              userId,
              status: 'requested',
              reason: input.reason,
              requestedAt: now,
              items: { create: items },
            },
            select: { id: true },
          });
          return created.id;
        },
        { maxWait: 10_000, timeout: 15_000 },
      ),
    );

    const [saved] = await this.listWhere({ id });
    return saved;
  }

  /** GET /api/me/returns: the customer's own requests, newest first. */
  listForCustomer(userId: string): Promise<CustomerReturn[]> {
    return this.listWhere({ userId });
  }

  private async listWhere(where: { id: bigint } | { userId: string }) {
    const records = await this.prisma.returnRequest.findMany({
      where,
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
      select: RETURN_SELECT,
    });
    const rows = await withRejectionNotices(this.prisma, records);
    return rows.map(({ record, rejection }) =>
      toCustomerReturn(record, rejection),
    );
  }

  /** The lines of this order's earlier requests that were not rejected, with their refunds. */
  private async earlierReturns(
    tx: Pick<PrismaService, 'returnRequest' | 'returnItem'>,
    orderId: bigint,
  ) {
    const requests = await tx.returnRequest.findMany({
      where: { orderId, status: { not: 'rejected' } },
      select: { id: true, status: true },
    });
    if (requests.length === 0) return [];
    const items = await tx.returnItem.findMany({
      where: { returnRequestId: { in: requests.map(({ id }) => id) } },
      select: {
        returnRequestId: true,
        orderItemId: true,
        quantity: true,
        refundAmount: true,
      },
    });
    return items.map((item) => ({
      orderItemId: item.orderItemId,
      quantity: item.quantity,
      status: requests.find(({ id }) => id === item.returnRequestId)!.status,
      refundCents: toCents(item.refundAmount),
    }));
  }
}
