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

/**
 * The pages with an address of their own, so a reload, Back and a shared link open the same page.
 * Home, the invoice and the review form use "/"; a product has productPath, guides and support
 * requests have their own files in utils/.
 */
const OWN_PATHS: Partial<Record<View, string>> = {
  "discount-notifications": DISCOUNT_NOTIFICATIONS_PATH,
  orders: ORDERS_PATH,
  returns: RETURNS_PATH,
  shop: "/shop",
  cart: "/cart",
  checkout: "/checkout",
  wishlist: "/wishlist",
  profile: "/profile",
  "pm-deliveries": "/staff/deliveries",
  "pm-reviews": "/staff/reviews",
  "pm-products": "/staff/products",
  "pm-invoices": "/staff/product-invoices",
  "sales-analytics": "/staff/overview",
  "sales-pricing": "/staff/pricing",
  "sales-invoices": "/staff/invoices",
  "sales-refunds": "/staff/refunds",
  support: "/staff/support",
};

/** One product page, so it can be reloaded, bookmarked and shared. */
export const productPath = (id: number | string) => `/products/${id}`;
export const productIdOf = (pathname: string) =>
  /^\/products\/([1-9]\d{0,18})$/.exec(pathname)?.[1] ?? null;

/** The address of a page in OWN_PATHS, or null for a view without one. */
export function ownPath(view: View): string | null {
  return OWN_PATHS[view] ?? null;
}

/** The view of an address in OWN_PATHS, or null. */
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

function customerLoginDestination(returnTo: View): View {
  // Entering the login page clears the invoice selection. The customer can reopen it from orders.
  if (returnTo === "invoice") return "orders";
  return returnTo === "login" || staffViews.has(returnTo) ? "home" : returnTo;
}

/** The page after signing in: the one they came from if their role can use it, else their first page. */
export function loginDestination(role: Role, returnTo: View): View {
  if (role === "Customer") return customerLoginDestination(returnTo);
  return roleNav[role].some(([, view]) => view === returnTo) ? returnTo : roleDefaults[role];
}

export function replaceSignedInLogin(
  role: Role | undefined,
  returnTo: View,
  requestId: SupportId | null,
): View | null {
  if (!role || window.location.pathname !== "/auth") return null;

  const destination = loginDestination(role, returnTo);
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
 * a product, a page of OWN_PATHS or home. An unknown address opens home.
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
  if (productIdOf(location.pathname)) return { view: "product", support: null, guide: null };
  const own = viewOfPath(location.pathname);
  if (own) return { view: own, support: null, guide: null };
  return { view: location.pathname === "/auth" ? "login" : "home", support: null, guide: null };
}
