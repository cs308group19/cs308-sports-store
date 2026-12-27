/** SCRUM-50. The words of the customer panel next to the agent's chat. */
import { ORDER_STATUS_LABEL } from "../services/orderApi";
import type { CustomerDetails } from "../services/supportApi";

type Order = CustomerDetails["orders"][number];

/** "2 Nov 2026", in the viewer's time zone. */
export function shortDate(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  }).format(date);
}

/** "2 × Pro Racket", with the size when the line has one: "1 × Court shoe (size 42)". */
export const lineLabel = (item: Order["items"][number]) =>
  `${item.quantity} × ${item.name}${item.size ? ` (size ${item.size})` : ""}`;

/** "2 × Pro Racket, 1 × Match Balls" */
export const orderContents = (items: Order["items"]) =>
  items.map(lineLabel).join(", ");

export const deliveryLabel = (status: Order["status"]) => ORDER_STATUS_LABEL[status] ?? status;

/** "3 items" for the cart's heading. Empty when there is nothing in it. */
export function cartCount(items: CustomerDetails["cart"]["items"]): string {
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  if (count === 0) return "";
  return count === 1 ? "1 item" : `${count} items`;
}
