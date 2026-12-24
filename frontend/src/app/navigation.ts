import type { Role } from "../types/models";
import type { SupportId } from "../services/supportApi";
import { parseGuidePath } from "../utils/guideRoutes";
import { parseSupportPath, type SupportRoute, supportPath } from "../utils/supportRoutes";

export type View =
  | "home"
  | "shop"
  | "product"
  /** SCRUM-134. One guide from the home page, at /guides/<slug>. A public customer page. */
  | "guide"
  | "cart"
  | "login"
  | "checkout"
  | "invoice"
  | "orders"
  /** SCRUM-45. Every return of the signed-in customer, at /returns. */
  | "returns"
  | "wishlist"
  | "discount-notifications"
  | "profile"
  | "review"
  | "support-requests"
  | "support-request"
  | "pm-products"
  | "pm-deliveries"
  | "pm-invoices"
  | "pm-reviews"
  | "sales-pricing"
  | "sales-invoices"
  | "sales-analytics"
  | "sales-refunds"
  | "support";

export const DISCOUNT_NOTIFICATIONS_PATH = "/notifications";
/** SCRUM-45. My orders and My returns have their own addresses, so a reload stays on the page. */
export const ORDERS_PATH = "/orders";
export const RETURNS_PATH = "/returns";

/** The customer pages with an address of their own (the other views use "/"). */
const OWN_PATHS: Partial<Record<View, string>> = {
  "discount-notifications": DISCOUNT_NOTIFICATIONS_PATH,
  orders: ORDERS_PATH,
  returns: RETURNS_PATH,
};

/** The address of /notifications, /orders or /returns, or null for a view without one. */
export function ownPath(view: View): string | null {
  return OWN_PATHS[view] ?? null;
}

/** The view of /notifications, /orders or /returns, or null. */
function viewOfPath(pathname: string): View | null {
  const found = Object.entries(OWN_PATHS).find(([, path]) => path === pathname);
  return found ? (found[0] as View) : null;
}

export const roleDefaults: Record<Role, View> = {
  Customer: "home",
  // SCRUM-131. The product manager starts on Deliveries, the first entry of their menu.
  "Product Manager": "pm-deliveries",
  "Sales Manager": "sales-analytics",
  "Support Agent": "support",
};

export const roleNav: Record<Role, Array<[string, View]>> = {
  Customer: [
    ["Home", "home"],
    ["Shop", "shop"],
    ["Orders", "orders"],
    ["Wishlist", "wishlist"],
  ],
  "Product Manager": [
    ["Deliveries", "pm-deliveries"],
    ["Review queue", "pm-reviews"],
    ["Products", "pm-products"],
    ["Invoices", "pm-invoices"],
  ],
  "Sales Manager": [
    ["Overview", "sales-analytics"],
    ["Pricing", "sales-pricing"],
    ["Invoices", "sales-invoices"],
    ["Refund requests", "sales-refunds"],
  ],
  "Support Agent": [["Support desk", "support"]],
};

export const staffViews = new Set<View>([
  "pm-products",
  "pm-deliveries",
  "pm-invoices",
  "pm-reviews",
  "sales-pricing",
  "sales-invoices",
  "sales-analytics",
  "sales-refunds",
  "support",
]);

export function customerLoginDestination(returnTo: View): View {
  // Entering the login page clears the invoice selection. The customer can reopen it from orders.
  if (returnTo === "invoice") return "orders";
  return returnTo === "login" || staffViews.has(returnTo) ? "home" : returnTo;
}

export function replaceSignedInLogin(
  role: Role | undefined,
  returnTo: View,
  requestId: SupportId | null,
): View | null {
  if (!role || window.location.pathname !== "/auth") return null;

  const destination = role === "Customer"
    ? customerLoginDestination(returnTo)
    : roleNav[role].some(([, view]) => view === returnTo) ? returnTo : roleDefaults[role];
  const path = destination === "support-request"
    ? supportPath(requestId)
    : destination === "support-requests"
      ? supportPath()
      : ownPath(destination) ?? "/";
  window.history.replaceState({}, "", path);
  return destination;
}

/**
 * The page an address opens: the login page, a support page (SCRUM-116), a guide (SCRUM-134),
 * /notifications, /orders, /returns or home. An unknown guide opens home.
 */
export function pageOf(
  location: Pick<Location, "pathname" | "search">,
): { view: View; support: SupportRoute | null; guide: string | null } {
  const support = parseSupportPath(location.pathname, location.search);
  if (support) {
    return { view: support.requestId === null ? "support-requests" : "support-request", support, guide: null };
  }
  const guide = parseGuidePath(location.pathname);
  if (guide) return { view: "guide", support: null, guide };
  const own = viewOfPath(location.pathname);
  if (own) return { view: own, support: null, guide: null };
  return { view: location.pathname === "/auth" ? "login" : "home", support: null, guide: null };
}
