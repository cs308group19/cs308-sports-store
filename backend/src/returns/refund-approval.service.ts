import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { toCents } from '../common/money.js';
import { answerWriteConflictWith409 } from '../common/write-conflict.js';
import type { OrderStatus } from '../generated/prisma/enums.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  type CustomerNoticeEmail,
  CustomerNoticeMailer,
} from '../mail/customer-notice.mailer.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StockService } from '../stock/stock.service.js';
import {
  approvalText,
  approvalTitle,
  findRejectionNotice,
  rejectionTitle,
} from './return-notices.js';
import { checkStaffAction, type StaffAction } from './return-rules.js';
import {
  STAFF_RETURN_SELECT,
  type StaffReturnRecord,
  toStaffReturn,
} from './returns.mapper.js';
import type { ReturnStatusShown, StaffReturn } from './returns.types.js';
import {
  checkRefundFitsPayment,
  findSuccessfulPayment,
  NO_PAYMENT_TO_REFUND,
} from './successful-payment.js';

const RETURN_NOT_FOUND = 'Return request not found.';

/** The 409 of an approval while part of the order is still on its way. */
export function notFullyDelivered(orderNumber: string): string {
  return `Order ${orderNumber} is not fully delivered yet. Approve this refund once the whole order is delivered.`;
}
const CHANGED_MEANWHILE =
  'This return was changed by someone else. Refresh the list and try again.';

/**
 * SCRUM-46. Course requirement 16: the sales manager evaluates a return request and, once the
 * product is back in the store, authorizes the refund. The product goes back in stock, the price
 * paid is refunded, and the customer is notified by email of the approval and the amount.
 */
@Injectable()
export class RefundApprovalService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StockService) private readonly stock: StockService,
    @Inject(CustomerNoticeMailer) private readonly mailer: CustomerNoticeMailer,
  ) {}

  /** GET /api/staff/returns?status=: newest first, optionally one status only. */
  async list(
    status: ReturnStatusShown | undefined,
    now = new Date(),
  ): Promise<StaffReturn[]> {
    return this.listWhere(status ? { status } : {}, now);
  }

  /** POST /api/staff/returns/:id/received: the product is back in the store. */
  async markReceived(id: bigint, now = new Date()): Promise<StaffReturn> {
    const found = await this.prisma.returnRequest.findUnique({
      where: { id },
      select: { orderId: true, status: true },
    });
    if (!found) throw new NotFoundException(RETURN_NOT_FOUND);
    const check = checkStaffAction(found.status, 'receive');
    if (!check.allowed) throw new ConflictException(check.reason);
    // A requested return of an order without a successful payment can only be rejected.
    if (!(await findSuccessfulPayment(this.prisma, found.orderId))) {
      throw new ConflictException(NO_PAYMENT_TO_REFUND);
    }

    // Only a request that is still `requested` changes; anything else explains why not.
    const { count } = await this.prisma.returnRequest.updateMany({
      where: { id, status: 'requested' },
      data: { status: 'received', updatedAt: now },
    });
    if (count === 0) await this.refuse(id, 'receive');
    return this.one(id, now);
  }

  /**
   * POST /api/staff/returns/:id/approve. One transaction with the order row locked: the status,
   * the stock, the Refund row, the payment and the notification change together.
   */
  async approve(
    id: bigint,
    managerId: string,
    now = new Date(),
  ): Promise<StaffReturn> {
    const email = await answerWriteConflictWith409(() =>
      this.prisma.$transaction(
        async (tx) => {
          const found = await tx.returnRequest.findUnique({
            where: { id },
            select: { orderId: true },
          });
          if (!found) throw new NotFoundException(RETURN_NOT_FOUND);
          const { orderId } = found;

          // The same lock as a cancel, a delivery update and a new return request of this order.
          const [lockedOrder] = await tx.$queryRaw<{ status: OrderStatus }[]>`
        SELECT status FROM public.orders WHERE id = ${orderId}::bigint FOR UPDATE`;

          const request = await tx.returnRequest.findUnique({
            where: { id },
            select: { status: true, returnNumber: true, userId: true },
          });
          if (!request) throw new NotFoundException(RETURN_NOT_FOUND);
          const check = checkStaffAction(request.status, 'approve');
          if (!check.allowed) throw new ConflictException(check.reason);

          // Requirement 14: an order is refunded only once it is delivered. A customer may return a
          // delivered item while another item of the order is still on its way, but the refund
          // waits until the whole order is delivered. The return stays received; nothing changes.
          if (lockedOrder?.status !== 'delivered') {
            const unfinished = await tx.order.findUnique({
              where: { id: orderId },
              select: { orderNumber: true },
            });
            throw new ConflictException(
              notFullyDelivered(unfinished?.orderNumber ?? ''),
            );
          }
          // Only money that was actually taken is refunded. This succeeded payment is the one the
          // Refund row points to, and its card is shown in the email.
          const payment = await findSuccessfulPayment(tx, orderId);
          if (!payment) throw new ConflictException(NO_PAYMENT_TO_REFUND);
          // It must be the only one, and all refunds of the order together must fit in it.
          const fits = await checkRefundFitsPayment(tx, orderId, id);
          if (!fits.allowed) throw new ConflictException(fits.reason);

          // Conditional on `received`, so a rejection at the same moment cannot also go through.
          const moved = await tx.returnRequest.updateMany({
            where: { id, status: 'received' },
            data: {
              status: 'refunded',
              resolvedBy: managerId,
              resolvedAt: now,
              updatedAt: now,
            },
          });
          if (moved.count === 0) throw new ConflictException(CHANGED_MEANWHILE);

          const items = await tx.returnItem.findMany({
            where: { returnRequestId: id },
            orderBy: { id: 'asc' },
            select: {
              orderItemId: true,
              productId: true,
              quantity: true,
              unitPricePaid: true,
              refundAmount: true,
              stockRestored: true,
              orderItem: { select: { variantId: true } },
            },
          });
          // Each returned unit goes back in stock once; popularity stays (it was still sold).
          await this.stock.putBack(
            tx,
            items
              .filter((item) => !item.stockRestored)
              .map((item) => ({
                productId: item.productId,
                variantId: item.orderItem.variantId,
                quantity: item.quantity,
              })),
            { lowerPopularity: false },
          );
          await tx.returnItem.updateMany({
            where: { returnRequestId: id, stockRestored: false },
            data: { stockRestored: true, stockRestoredAt: now },
          });

          const totalCents = items.reduce(
            (sum, item) => sum + toCents(item.refundAmount),
            0,
          );
          const refund = await tx.refund.create({
            data: {
              returnRequestId: id,
              orderId,
              paymentId: payment.id,
              approvedBy: managerId,
              amount: totalCents / 100,
              refundedAt: now,
            },
            select: { id: true },
          });
          await this.refundPaymentIfEverythingReturned(tx, orderId);

          const order = await tx.order.findUnique({
            where: { id: orderId },
            select: { orderNumber: true },
          });
          const lines = await tx.orderItem.findMany({
            where: { orderId },
            select: { id: true, productName: true, productSize: true },
          });
          const bought = (orderItemId: bigint) => {
            const line = lines.find(({ id: lineId }) => lineId === orderItemId);
            return {
              productName: line?.productName ?? 'Product',
              ...(line?.productSize ? { size: line.productSize } : {}),
            };
          };
          const text = approvalText(
            request.returnNumber,
            order?.orderNumber ?? '',
            items.map((item) => ({
              ...bought(item.orderItemId),
              quantity: item.quantity,
              unitPricePaidCents: toCents(item.unitPricePaid),
              refundCents: toCents(item.refundAmount),
            })),
          );
          const notification = await tx.notification.create({
            data: {
              userId: request.userId,
              type: 'refund',
              title: approvalTitle(request.returnNumber),
              body: text,
              orderId,
            },
            select: { id: true },
          });
          const customer = await tx.profile.findUniqueOrThrow({
            where: { id: request.userId },
            select: { email: true, fullName: true },
          });
          // Plain data only: the mailer builds the email after the commit.
          const email: CustomerNoticeEmail = {
            to: customer.email,
            name: customer.fullName,
            content: {
              kind: 'refund',
              returnNumber: request.returnNumber,
              orderNumber: order?.orderNumber ?? '',
              fullName: customer.fullName,
              card: { brand: payment.cardBrand, last4: payment.cardLast4 },
              refundedAt: now.toISOString(),
              items: items.map((item) => ({
                ...bought(item.orderItemId),
                quantity: item.quantity,
                unitPricePaid: item.unitPricePaid.toString(),
                refundAmount: item.refundAmount.toString(),
              })),
            },
            notificationId: notification.id,
            refundId: refund.id,
          };
          return email;
        },
        { maxWait: 10_000, timeout: 15_000 },
      ),
    );

    // Only after the commit, so an approval that rolled back is never emailed. The mailer builds
    // the email from the plain data; if that fails, the refund stays done.
    this.mailer.enqueue(email);
    return this.one(id, now);
  }

  /** POST /api/staff/returns/:id/reject with { reason }. The reason is the notification's body. */
  async reject(
    id: bigint,
    managerId: string,
    reason: string,
    now = new Date(),
  ): Promise<StaffReturn> {
    const email = await answerWriteConflictWith409(() =>
      this.prisma.$transaction(
        async (tx) => {
          const found = await tx.returnRequest.findUnique({
            where: { id },
            select: { orderId: true },
          });
          if (!found) throw new NotFoundException(RETURN_NOT_FOUND);
          const { orderId } = found;

          // The same order lock as approve, taken before any write. Without it, an approve and a
          // reject of the same return at the same moment each waited for the other (a deadlock).
          await tx.$queryRaw`
        SELECT status FROM public.orders WHERE id = ${orderId}::bigint FOR UPDATE`;

          // Read again under the lock: an approval that just committed is seen here.
          const request = await tx.returnRequest.findUnique({
            where: { id },
            select: { status: true, returnNumber: true, userId: true },
          });
          if (!request) throw new NotFoundException(RETURN_NOT_FOUND);
          const check = checkStaffAction(request.status, 'reject');
          if (!check.allowed) throw new ConflictException(check.reason);

          const moved = await tx.returnRequest.updateMany({
            where: { id, status: { in: ['requested', 'received'] } },
            data: {
              status: 'rejected',
              resolvedBy: managerId,
              resolvedAt: now,
              updatedAt: now,
            },
          });
          if (moved.count === 0) throw new ConflictException(CHANGED_MEANWHILE);

          const order = await tx.order.findUnique({
            where: { id: orderId },
            select: { orderNumber: true },
          });
          const notification = await tx.notification.create({
            data: {
              userId: request.userId,
              type: 'refund',
              title: rejectionTitle(request.returnNumber),
              body: reason,
              orderId,
            },
            select: { id: true },
          });
          const customer = await tx.profile.findUniqueOrThrow({
            where: { id: request.userId },
            select: { email: true, fullName: true },
          });
          const email: CustomerNoticeEmail = {
            to: customer.email,
            name: customer.fullName,
            content: {
              kind: 'rejection',
              returnNumber: request.returnNumber,
              orderNumber: order?.orderNumber ?? '',
              fullName: customer.fullName,
              reason,
            },
            notificationId: notification.id,
          };
          return email;
        },
        { maxWait: 10_000, timeout: 15_000 },
      ),
    );

    this.mailer.enqueue(email);
    return this.one(id, now);
  }

  /**
   * The payment becomes `refunded` only when every unit of every line of the order is in a
   * refunded request. A partly returned order keeps its payment `succeeded`.
   */
  private async refundPaymentIfEverythingReturned(
    tx: Prisma.TransactionClient,
    orderId: bigint,
  ): Promise<void> {
    const lines = await tx.orderItem.findMany({
      where: { orderId },
      select: { id: true, quantity: true },
    });
    const refunded = await tx.returnRequest.findMany({
      where: { orderId, status: 'refunded' },
      select: { id: true },
    });
    const returned = await tx.returnItem.findMany({
      where: { returnRequestId: { in: refunded.map(({ id }) => id) } },
      select: { orderItemId: true, quantity: true },
    });
    const everything = lines.every(
      (line) =>
        returned
          .filter((item) => item.orderItemId === line.id)
          .reduce((sum, item) => sum + item.quantity, 0) === line.quantity,
    );
    if (everything) {
      await tx.payment.updateMany({
        where: { orderId, status: 'succeeded' },
        data: { status: 'refunded' },
      });
    }
  }

  /** 404 for an unknown request, otherwise 409 with the reason the move is not allowed. */
  private async refuse(id: bigint, action: StaffAction): Promise<never> {
    const row = await this.prisma.returnRequest.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!row) throw new NotFoundException(RETURN_NOT_FOUND);
    const check = checkStaffAction(row.status, action);
    throw new ConflictException(
      check.allowed ? CHANGED_MEANWHILE : check.reason,
    );
  }

  private async one(id: bigint, now: Date): Promise<StaffReturn> {
    const [row] = await this.listWhere({ id }, now);
    if (!row) throw new NotFoundException(RETURN_NOT_FOUND);
    return row;
  }

  private async listWhere(
    where: { id: bigint } | { status?: ReturnStatusShown },
    now: Date,
  ): Promise<StaffReturn[]> {
    const records: StaffReturnRecord[] =
      await this.prisma.returnRequest.findMany({
        where,
        orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
        select: STAFF_RETURN_SELECT,
      });
    const orderIds = [...new Set(records.map(({ orderId }) => orderId))];
    // A rejected request's reason and email time are on its refund notification.
    const notices =
      orderIds.length === 0
        ? []
        : await this.prisma.notification.findMany({
            where: { orderId: { in: orderIds }, type: 'refund' },
            select: { title: true, body: true, emailedAt: true },
          });
    return records.map((record) =>
      toStaffReturn(
        record,
        findRejectionNotice(record.returnNumber, notices),
        now,
      ),
    );
  }
}
