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
