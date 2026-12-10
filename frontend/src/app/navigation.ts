import type { Role } from "../types/models";
import type { SupportId } from "../services/supportApi";
import { supportPath } from "../utils/supportRoutes";

export type View =
  | "home"
  | "shop"
  | "product"
  | "cart"
  | "login"
  | "checkout"
  | "invoice"
  | "orders"
  | "wishlist"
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

export const roleDefaults: Record<Role, View> = {
  Customer: "home",
  "Product Manager": "pm-products",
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
    ["Products", "pm-products"],
    ["Deliveries", "pm-deliveries"],
    ["Invoices", "pm-invoices"],
    ["Review queue", "pm-reviews"],
  ],
  "Sales Manager": [
    ["Overview", "sales-analytics"],
    ["Pricing", "sales-pricing"],
    ["Invoices", "sales-invoices"],
    ["Refunds", "sales-refunds"],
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

export function replaceSignedInLogin(
  role: Role | undefined,
  returnTo: View,
  requestId: SupportId | null,
): View | null {
  if (!role || window.location.pathname !== "/auth") return null;

  const allowed = role === "Customer"
    ? returnTo !== "login" && !staffViews.has(returnTo)
    : roleNav[role].some(([, view]) => view === returnTo);
  const destination = allowed ? returnTo : roleDefaults[role];
  const path = destination === "support-request"
    ? supportPath(requestId)
    : destination === "support-requests"
      ? supportPath()
      : "/";
  window.history.replaceState({}, "", path);
  return destination;
}
