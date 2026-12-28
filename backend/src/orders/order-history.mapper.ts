import type { OrderStatus, ReviewStatus } from '../generated/prisma/enums.js';
import { catalogueId } from '../common/id.js';
import {
  type DecimalLike,
  roundToCents,
  toCents,
  toNumber,
} from '../common/money.js';
import { rejectionReason } from '../returns/return-notices.js';
import { unitsLeftToReturn } from '../returns/return-rules.js';
import { isReturnStatus } from '../returns/returns.types.js';
import { checkCancel } from './order-cancel.rules.js';
import { isWithinReturnWindow, returnDeadline } from './return-window.js';
import {
  type OrderHistoryItem,
  type OrderHistoryLine,
  type OrderHistoryReturn,
  type OrderHistoryStatus,
  ORDER_HISTORY_STATUSES,
} from './order-history.types.js';

/** The rows one order is shown from. Prisma returns NUMERIC columns as Decimal. */
export interface OrderHistoryRecord {
  id: bigint;
  orderNumber: string;
  status: string;
  totalAmount: DecimalLike;
  createdAt: Date;
  invoice: { id: bigint } | null;
  /** Every delivery row of the order, whatever its status (one per order line). */
  deliveries: Array<{ status: OrderStatus }>;
  /** The order's refund notifications; a rejected return's reason is one of them. None if absent. */
  notifications?: Array<{ title: string; body: string }>;
  items: Array<{
    id: bigint;
    productId: bigint;
    productName: string;
    productModel: string | null;
    productImageUrl: string | null;
    productSize?: string | null;
    quantity: number;
    unitListPrice: DecimalLike;
    discountRate: DecimalLike;
    unitPricePaid: DecimalLike;
    lineTotal: DecimalLike;
    product: {
      reviews: Array<{
        rating: number;
        comment: string | null;
        commentStatus: ReviewStatus;
      }>;
    };
    deliveries: Array<{ id: bigint }>;
    /** The line's return items with their request, oldest first. None if absent. */
    returnItems?: Array<{
      quantity: number;
      unitPricePaid: DecimalLike;
      refundAmount: DecimalLike;
      returnRequest: {
        id: bigint;
        returnNumber: string;
        status: string;
        refund: { refundedAt: Date } | null;
      };
    }>;
  }>;
}

function isOrderHistoryStatus(value: string): value is OrderHistoryStatus {
  return (ORDER_HISTORY_STATUSES as readonly string[]).includes(value);
}

type LineRecord = OrderHistoryRecord['items'][number];

/** SCRUM-45. Each return request of a line, with the reason if the sales manager rejected it. */
function toReturns(
  item: LineRecord,
  notifications: NonNullable<OrderHistoryRecord['notifications']>,
): OrderHistoryReturn[] {
  return (item.returnItems ?? []).map(
    ({ quantity, unitPricePaid, refundAmount, returnRequest }) => {
      const { id, returnNumber, status, refund } = returnRequest;
      if (!isReturnStatus(status)) {
        throw new TypeError(`Unknown return status: ${status}`);
      }
      const priceCents = toCents(unitPricePaid) * quantity;
      const refundCents = toCents(refundAmount);
      return {
        id: id.toString(),
        returnNumber,
        status,
        quantity,
        priceTotal: priceCents / 100,
        taxShare: (refundCents - priceCents) / 100,
        refundAmount: refundCents / 100,
        refundedAt: refund?.refundedAt.toISOString() ?? null,
        rejectionReason:
          status === 'rejected'
            ? rejectionReason(returnNumber, notifications)
            : null,
      };
    },
  );
}

/**
 * The line is shown as the customer paid for it. The product name is the one stored on the order,
 * so a later rename does not change it. A delivered line can be returned until the deadline, up to
 * the units not already in a request that was not rejected.
 */
function toLine(
  item: LineRecord,
  order: { cancelled: boolean; returnsOpen: boolean },
  notifications: NonNullable<OrderHistoryRecord['notifications']>,
): OrderHistoryLine {
  const review = item.product.reviews[0] ?? null;
  const delivered = item.deliveries.length > 0;
  const returns = toReturns(item, notifications);
  return {
    id: catalogueId(item.id),
    productId: catalogueId(item.productId),
    name: item.productName,
    model: item.productModel,
    ...(item.productSize ? { size: item.productSize } : {}),
    imageUrl: item.productImageUrl,
    quantity: item.quantity,
    unitListPrice: roundToCents(toNumber(item.unitListPrice)),
    discountRate: toNumber(item.discountRate),
    unitPricePaid: roundToCents(toNumber(item.unitPricePaid)),
    lineTotal: roundToCents(toNumber(item.lineTotal)),
    delivered,
    returnableQuantity:
      delivered && !order.cancelled && order.returnsOpen
        ? unitsLeftToReturn(item.quantity, returns)
        : 0,
    returns,
    review: review
      ? {
          rating: review.rating,
          hasComment: review.comment !== null,
          commentStatus:
            review.comment === null || review.commentStatus === 'not_applicable'
              ? null
              : review.commentStatus,
        }
      : null,
  };
}

/** Turns one saved order into the entry GET /api/me/orders returns, as it stands at `now`. */
export function toOrderHistoryItem(
  record: OrderHistoryRecord,
  now = new Date(),
): OrderHistoryItem {
  if (!isOrderHistoryStatus(record.status)) {
    throw new TypeError(`Unknown order status: ${record.status}`);
  }
  return {
    id: catalogueId(record.id),
    orderNumber: record.orderNumber,
    placedAt: record.createdAt.toISOString(),
    status: record.status,
    total: roundToCents(toNumber(record.totalAmount)),
    cancellable: checkCancel(
      record.status,
      record.deliveries.map(({ status }) => status),
    ).allowed,
    returnDeadline: returnDeadline(record.createdAt).toISOString(),
    invoiceId: record.invoice ? catalogueId(record.invoice.id) : null,
    items: record.items.map((item) =>
      toLine(
        item,
        {
          cancelled: record.status === 'cancelled',
          returnsOpen: isWithinReturnWindow(record.createdAt, now),
        },
        record.notifications ?? [],
      ),
    ),
  };
}
