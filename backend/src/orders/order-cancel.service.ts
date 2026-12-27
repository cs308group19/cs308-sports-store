import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { catalogueId } from '../common/id.js';
import { formatCents, toCents } from '../common/money.js';
import { answerWriteConflictWith409 } from '../common/write-conflict.js';
import { OrderStatus, type PaymentStatus } from '../generated/prisma/enums.js';
import {
  type CustomerNoticeEmail,
  CustomerNoticeMailer,
} from '../mail/customer-notice.mailer.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StockService } from '../stock/stock.service.js';
import { checkCancel } from './order-cancel.rules.js';

/** What POST /api/me/orders/:id/cancel answers. Money is in dollars. */
export interface CancelOrderResponse {
  id: number | string;
  orderNumber: string;
  status: 'cancelled';
  cancelledAt: string;
  /**
   * The order total, delivery fee included: everything the customer paid. 0 when the order had
   * no succeeded payment, because then no money was taken.
   */
  refundedAmount: number;
  /** refunded once the simulated card refund is recorded; null for an order without a payment. */
  paymentStatus: PaymentStatus | null;
}

/** The same answer for an unknown order and for someone else's order. */
const ORDER_NOT_FOUND = 'Order not found.';

/** The 409 when what was taken is not exactly the order total, once. */
const PAYMENT_NEEDS_A_CHECK =
  'This order cannot be cancelled online because its payment needs to be checked first. Please contact support.';

/**
 * SCRUM-44. A customer cancels their own order while it is still processing. The order, its
 * deliveries, the stock, the payment and the notification change together in one transaction;
 * the email is built from plain data and sent after it commits.
 */
@Injectable()
export class OrderCancelService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StockService) private readonly stock: StockService,
    @Inject(CustomerNoticeMailer) private readonly mailer: CustomerNoticeMailer,
  ) {}

  async cancel(
    userId: string,
    orderId: bigint,
    now = new Date(),
  ): Promise<CancelOrderResponse> {
    const { response, email } = await answerWriteConflictWith409(() =>
      this.prisma.$transaction(
        async (tx) => {
          // Lock the order row first, the same way a product manager's delivery update does. A
          // cancel and an "in transit" update of the same order then take turns: whichever comes
          // second sees the first one's committed change and is refused with a 409.
          const [lockedOrder] = await tx.$queryRaw<{ status: OrderStatus }[]>`
        SELECT status FROM public.orders WHERE id = ${orderId}::bigint FOR UPDATE`;
          if (!lockedOrder) throw new NotFoundException(ORDER_NOT_FOUND);

          const order = await tx.order.findUnique({
            where: { id: orderId },
            select: {
              userId: true,
              orderNumber: true,
              status: true,
              totalAmount: true,
              // Read only, for the email's breakdown.
              subtotal: true,
              deliveryFee: true,
              taxAmount: true,
            },
          });
          if (!order || order.userId !== userId) {
            throw new NotFoundException(ORDER_NOT_FOUND);
          }

          const deliveries = await tx.delivery.findMany({
            where: { orderId },
            select: { status: true },
          });
          const check = checkCancel(
            order.status,
            deliveries.map(({ status }) => status),
          );
          if (!check.allowed) throw new ConflictException(check.reason);

          // A cancel gives back the whole order total, so exactly that must have been taken, in one
          // payment. Two successful payments, or another amount, are refused before anything
          // changes. No successful payment at all is fine: then nothing is refunded (see below).
          const taken = await tx.payment.findMany({
            where: { orderId, status: 'succeeded' },
            select: { amount: true },
          });
          const totalCents = toCents(order.totalAmount);
          if (
            taken.length > 1 ||
            taken.some(({ amount }) => toCents(amount) !== totalCents)
          ) {
            throw new ConflictException(PAYMENT_NEEDS_A_CHECK);
          }

          await tx.order.update({
            where: { id: orderId },
            data: {
              status: OrderStatus.cancelled,
              cancelledAt: now,
              updatedAt: now,
            },
          });
          await tx.delivery.updateMany({
            where: { orderId },
            data: { status: OrderStatus.cancelled, updatedAt: now },
          });

          const items = await tx.orderItem.findMany({
            where: { orderId },
            // productName, productSize and lineTotal are read only, for the email.
            select: {
              productId: true,
              variantId: true,
              quantity: true,
              productName: true,
              productSize: true,
              lineTotal: true,
            },
          });
          await this.stock.putBack(tx, items, { lowerPopularity: true });

          // The succeeded payment this cancel refunds, read before the update below changes its
          // status. The email shows only its card, never the card of an older failed attempt.
          const refundedPayment = await tx.payment.findFirst({
            where: { orderId, status: 'succeeded' },
            orderBy: { id: 'asc' },
            select: { cardBrand: true, cardLast4: true },
          });
          // The payment is simulated, so the refund is recorded at once. The invoice stays.
          const refundedPayments = await tx.payment.updateMany({
            where: { orderId, status: 'succeeded' },
            data: { status: 'refunded' },
          });
          // The answer reports the payment this cancel refunded. An older failed attempt of the same
          // order must not hide it. When nothing was refunded, it reports the order's first payment
          // row as it is (failed, pending or already refunded), or null when there is none.
          // For the email: money was taken if this cancel refunded it, or if it was already refunded.
          const paymentTaken =
            refundedPayments.count > 0 ||
            (await tx.payment.findFirst({
              where: { orderId, status: 'refunded' },
              select: { id: true },
            })) !== null;
          let paymentStatus: PaymentStatus | null = 'refunded';
          if (refundedPayments.count === 0) {
            const payment = await tx.payment.findFirst({
              where: { orderId },
              orderBy: { id: 'asc' },
              select: { status: true },
            });
            paymentStatus = payment?.status ?? null;
          }

          const { refundedCents, text } = cancelRefund(
            order.orderNumber,
            refundedPayments.count,
            totalCents,
          );
          const notification = await tx.notification.create({
            data: {
              userId,
              type: 'order',
              title: `Order ${order.orderNumber} cancelled`,
              body: text,
              orderId,
            },
            select: { id: true },
          });
          const customer = await tx.profile.findUniqueOrThrow({
            where: { id: userId },
            select: { email: true, fullName: true },
          });

          // Plain data only: the mailer builds the email after the commit.
          const email: CustomerNoticeEmail = {
            to: customer.email,
            name: customer.fullName,
            content: {
              kind: 'cancel',
              orderNumber: order.orderNumber,
              fullName: customer.fullName,
              refunded: refundedPayments.count > 0,
              paymentTaken,
              card: {
                brand: refundedPayment?.cardBrand,
                last4: refundedPayment?.cardLast4,
              },
              cancelledAt: now.toISOString(),
              items: items.map((item) => ({
                productName: item.productName,
                ...(item.productSize ? { size: item.productSize } : {}),
                quantity: item.quantity,
                lineTotal: item.lineTotal.toString(),
              })),
              subtotal: order.subtotal.toString(),
              deliveryFee: order.deliveryFee?.toString() ?? null,
              taxAmount: order.taxAmount.toString(),
              totalAmount: order.totalAmount.toString(),
            },
            notificationId: notification.id,
          };
          const response: CancelOrderResponse = {
            id: catalogueId(orderId),
            orderNumber: order.orderNumber,
            status: 'cancelled',
            cancelledAt: now.toISOString(),
            refundedAmount: refundedCents / 100,
            paymentStatus,
          };
          return { response, email };
        },
        // Waiting for a manager's lock on the same order counts towards the timeout.
        { maxWait: 10_000, timeout: 15_000 },
      ),
    );

    // Only after the commit: a cancel that rolled back is never emailed.
    this.mailer.enqueue(email);
    return response;
  }
}

/** The in-app notification of a cancel (the email has its own layout, see mail/customer-emails.ts). */
export function cancelEmailText(
  orderNumber: string,
  refundedCents: number,
): string {
  return [
    `Your order ${orderNumber} was cancelled.`,
    `Refunded amount: ${formatCents(refundedCents)} (the full order total, delivery fee included).`,
    'The refund goes back to the card you paid with.',
  ].join('\n');
}

export function unpaidCancelText(orderNumber: string): string {
  return [
    `Your order ${orderNumber} was cancelled.`,
    'Nothing was refunded because this order has no payment to refund.',
  ].join('\n');
}

/**
 * What a cancel refunds, and the words of its notification and email. `refundedRows` is how many
 * succeeded payments the cancel just set to refunded. With none (the payment failed, is pending,
 * was already refunded or is missing) no money was taken, so nothing is refunded or promised.
 */
export function cancelRefund(
  orderNumber: string,
  refundedRows: number,
  totalCents: number,
): { refundedCents: number; text: string } {
  if (refundedRows > 0) {
    return {
      refundedCents: totalCents,
      text: cancelEmailText(orderNumber, totalCents),
    };
  }
  return { refundedCents: 0, text: unpaidCancelText(orderNumber) };
}
