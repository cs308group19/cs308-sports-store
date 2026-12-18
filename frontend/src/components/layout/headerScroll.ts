/** The header shrinks once the page is scrolled past this line. */
export const COMPACT_AFTER = 150;

/**
 * Once shrunk, the header only grows back when the page is scrolled above this lower line.
 *
 * Shrinking makes the header 20px shorter. On pages where the header sits in the page flow
 * (Shop, product pages, staff pages), the content below moves up by those 20px and the
 * browser moves the scroll position back by about the same amount. With a single line at 150,
 * that jump crossed the line again and the header grew and shrank in a loop. The 60px gap
 * between the two lines is wider than the 20px jump, so the jump can never undo the change.
 */
export const EXPAND_BELOW = 90;

/** Whether the header should be compact, given whether it is compact now and the scroll position. */
export function nextCompact(wasCompact: boolean, scrollY: number): boolean {
  return wasCompact ? scrollY >= EXPAND_BELOW : scrollY > COMPACT_AFTER;
}
