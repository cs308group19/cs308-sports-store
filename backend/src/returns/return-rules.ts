/**
 * SCRUM-45. How many units of an order line can still be asked back: what was bought minus what
 * is already in a request that was not rejected (a rejected request frees its units again).
 */
export function unitsLeftToReturn(
  quantityBought: number,
  requests: ReadonlyArray<{ status: string; quantity: number }>,
): number {
  const taken = requests
    .filter(({ status }) => status !== 'rejected')
    .reduce((sum, { quantity }) => sum + quantity, 0);
  return Math.max(quantityBought - taken, 0);
}

/** SCRUM-46. What the sales manager can do with a return request. */
export type StaffAction = 'receive' | 'approve' | 'reject';

export type StaffActionCheck =
  { allowed: true } | { allowed: false; reason: string };

/**
 * SCRUM-46. Course requirement 16: the sales manager evaluates the request and, upon receiving the
 * product back, authorizes the refund. So a request moves only like this:
 *
 *   requested ──receive──▶ received ──approve──▶ refunded
 *       └──────reject──────────┴──────reject──▶ rejected
 *
 * Every other move is refused, so a request is never approved twice or approved before the product
 * is back. (The status `approved` exists in the database enum but is never stored: approving
 * refunds in the same step.)
 */
export function checkStaffAction(
  status: string,
  action: StaffAction,
): StaffActionCheck {
  if (status === 'refunded') {
    return {
      allowed: false,
      reason:
        action === 'approve'
          ? 'This refund was already approved.'
          : 'This return was already refunded, so it can no longer change.',
    };
  }
  if (status === 'rejected') {
    return {
      allowed: false,
      reason: 'This return was rejected, so it can no longer change.',
    };
  }
  if (status !== 'requested' && status !== 'received') {
    return { allowed: false, reason: 'This return can no longer change.' };
  }
  if (action === 'receive' && status !== 'requested') {
    return {
      allowed: false,
      reason: 'This return is already marked as received.',
    };
  }
  if (action === 'approve' && status !== 'received') {
    return {
      allowed: false,
      reason:
        'Mark the return as received before approving the refund: the store must have the product back.',
    };
  }
  return { allowed: true };
}
