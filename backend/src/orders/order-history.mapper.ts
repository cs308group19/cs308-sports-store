import type { OrderStatus, ReviewStatus } from '../generated/prisma/enums.js';
import { catalogueId } from '../common/id.js';
import { type DecimalLike, roundToCents, toNumber } from '../common/money.js';
import { checkCancel } from './order-cancel.rules.js';
import { returnDeadline } from './return-window.js';
import {
  type OrderHistoryItem,
  type OrderHistoryLine,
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
  items: Array<{
    id: bigint;
    productId: bigint;
    productName: string;
    productModel: string | null;
    productImageUrl: string | null;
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
  }>;
}

function isOrderHistoryStatus(value: string): value is OrderHistoryStatus {
  return (ORDER_HISTORY_STATUSES as readonly string[]).includes(value);
}

/** The line is shown as the customer paid for it. The product name is the one stored on the order, so a later rename does not change it. */
function toLine(item: OrderHistoryRecord['items'][number]): OrderHistoryLine {
  const review = item.product.reviews[0] ?? null;
  return {
    id: catalogueId(item.id),
    productId: catalogueId(item.productId),
    name: item.productName,
    model: item.productModel,
    imageUrl: item.productImageUrl,
    quantity: item.quantity,
    unitListPrice: roundToCents(toNumber(item.unitListPrice)),
    discountRate: toNumber(item.discountRate),
    unitPricePaid: roundToCents(toNumber(item.unitPricePaid)),
    lineTotal: roundToCents(toNumber(item.lineTotal)),
    delivered: item.deliveries.length > 0,
    returnableQuantity: 0,
    returns: [],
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

/** Turns one saved order into the entry GET /api/me/orders returns. */
export function toOrderHistoryItem(
  record: OrderHistoryRecord,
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
    items: record.items.map(toLine),
  };
}
