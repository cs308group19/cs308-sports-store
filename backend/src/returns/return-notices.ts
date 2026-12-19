/**
 * SCRUM-45 and SCRUM-46. The notification saved when a return is rejected. There is no column for
 * the rejection reason (and no migration), so the reason is the notification's body and the
 * return number is in its title. This one function writes the title and is used to find it again.
 */
export function rejectionTitle(returnNumber: string): string {
  return `Return ${returnNumber} rejected`;
}

/** The rejection reason of a return, found among its order's refund notifications, or null. */
export function rejectionReason(
  returnNumber: string,
  notifications: ReadonlyArray<{ title: string; body: string }>,
): string | null {
  const title = rejectionTitle(returnNumber);
  return notifications.find((notice) => notice.title === title)?.body ?? null;
}
