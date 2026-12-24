import { OrderStatus } from '../generated/prisma/enums.js';

export type CancelCheck =
  { allowed: true } | { allowed: false; reason: string };

/**
 * SCRUM-44. Course requirement 14: an order can be cancelled only while it is "processing".
 *
 * The order shows the status of its least advanced delivery, so an order can still say processing
 * while one of its items is already in transit. That is why every delivery row must be processing
 * too: nothing of the order may have left the warehouse.
 */
export function checkCancel(
  orderStatus: OrderStatus,
  deliveryStatuses: readonly OrderStatus[],
): CancelCheck {
  if (orderStatus === OrderStatus.cancelled) {
    return { allowed: false, reason: 'This order is already cancelled.' };
  }
  const everythingProcessing =
    orderStatus === OrderStatus.processing &&
    deliveryStatuses.every((status) => status === OrderStatus.processing);
  if (!everythingProcessing) {
    return {
      allowed: false,
      reason:
        'This order can no longer be cancelled because it has already shipped. Only orders that are still processing can be cancelled.',
    };
  }
  return { allowed: true };
}
