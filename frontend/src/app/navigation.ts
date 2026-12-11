import type { Role } from "../types/models";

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
