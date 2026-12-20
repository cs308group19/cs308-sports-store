import { type DecimalLike, toCents } from '../common/money.js';
import type { OrderHistoryStatus } from '../orders/order-history.types.js';
import { daysSincePurchase } from '../orders/return-window.js';
import {
  type CustomerReturn,
  isReturnStatus,
  type ReturnItemView,
  type StaffReturn,
} from './returns.types.js';

/** The rows one return request is shown from. Prisma returns NUMERIC columns as Decimal. */
export interface ReturnRecord {
  id: bigint;
  returnNumber: string;
  orderId: bigint;
  status: string;
  reason: string;
  requestedAt: Date;
  order: { orderNumber: string; createdAt: Date; status: OrderHistoryStatus };
  items: Array<{
    id: bigint;
    orderItemId: bigint;
    productId: bigint;
    quantity: number;
    unitPricePaid: DecimalLike;
    refundAmount: DecimalLike;
    orderItem: { productName: string };
  }>;
  refund: { refundedAt: Date } | null;
}

/** What the list routes read: the request, its order, its lines with names, and its refund. */
export const RETURN_SELECT = {
  id: true,
  returnNumber: true,
  orderId: true,
  status: true,
  reason: true,
  requestedAt: true,
  order: { select: { orderNumber: true, createdAt: true, status: true } },
  items: {
    orderBy: { id: 'asc' as const },
    select: {
      id: true,
      orderItemId: true,
      productId: true,
      quantity: true,
      unitPricePaid: true,
      refundAmount: true,
      orderItem: { select: { productName: true } },
    },
  },
  refund: { select: { refundedAt: true } },
};

const dollars = (cents: number) => cents / 100;

/** One line with the split the customer and the sales manager see: price paid × quantity + tax. */
function toItem(item: ReturnRecord['items'][number]): ReturnItemView {
  const unitCents = toCents(item.unitPricePaid);
  const priceCents = unitCents * item.quantity;
  const refundCents = toCents(item.refundAmount);
  return {
    id: item.id.toString(),
    orderItemId: item.orderItemId.toString(),
    productId: item.productId.toString(),
    productName: item.orderItem.productName,
    quantity: item.quantity,
    unitPricePaid: dollars(unitCents),
    priceTotal: dollars(priceCents),
    taxShare: dollars(refundCents - priceCents),
    refundAmount: dollars(refundCents),
  };
}

/** Turns one saved return request into what GET /api/me/returns sends. */
export function toCustomerReturn(
  record: ReturnRecord,
  rejectionReason: string | null,
): CustomerReturn {
  if (!isReturnStatus(record.status)) {
    throw new TypeError(`Unknown return status: ${record.status}`);
  }
  const items = record.items.map(toItem);
  const cents = (pick: (item: ReturnItemView) => number) =>
    items.reduce((sum, item) => sum + Math.round(pick(item) * 100), 0);
  return {
    id: record.id.toString(),
    returnNumber: record.returnNumber,
    orderId: record.orderId.toString(),
    orderNumber: record.order.orderNumber,
    orderStatus: record.order.status,
    status: record.status,
    reason: record.reason,
    requestedAt: record.requestedAt.toISOString(),
    items,
    itemsTotal: dollars(cents((item) => item.priceTotal)),
    taxTotal: dollars(cents((item) => item.taxShare)),
    refundAmount: dollars(cents((item) => item.refundAmount)),
    refundedAt: record.refund?.refundedAt.toISOString() ?? null,
    rejectionReason: record.status === 'rejected' ? rejectionReason : null,
  };
}

/** SCRUM-46. What the sales manager's list adds: who asked, who decided and the email. */
export interface StaffReturnRecord extends ReturnRecord {
  userId: string;
  resolvedAt: Date | null;
  user: { fullName: string; email: string };
  resolver: { fullName: string } | null;
  refund: { refundedAt: Date; notifiedAt: Date | null } | null;
}

export const STAFF_RETURN_SELECT = {
  ...RETURN_SELECT,
  userId: true,
  resolvedAt: true,
  user: { select: { fullName: true, email: true } },
  resolver: { select: { fullName: true } },
  refund: { select: { refundedAt: true, notifiedAt: true } },
};

/**
 * One request for the sales manager's page. The email time is the refund's notifiedAt for an
 * approved refund and the rejection notification's emailedAt for a rejected request.
 */
export function toStaffReturn(
  record: StaffReturnRecord,
  rejection: { body: string; emailedAt: Date | null } | null,
  now: Date,
): StaffReturn {
  const emailSentAt =
    record.status === 'refunded'
      ? (record.refund?.notifiedAt ?? null)
      : record.status === 'rejected'
        ? (rejection?.emailedAt ?? null)
        : null;
  return {
    ...toCustomerReturn(record, rejection?.body ?? null),
    customer: {
      id: record.userId,
      name: record.user.fullName,
      email: record.user.email,
    },
    purchasedAt: record.order.createdAt.toISOString(),
    daysSincePurchase: daysSincePurchase(record.order.createdAt, now),
    resolvedAt: record.resolvedAt?.toISOString() ?? null,
    resolvedBy: record.resolver?.fullName ?? null,
    emailSentAt: emailSentAt?.toISOString() ?? null,
  };
}
