import type { CategorySummary } from "../../services/productApi";

export interface FooterSport {
  slug: string;
  name: string;
}

/** Shown until GET /api/categories answers, and if it fails: the store's demo categories. */
export const DEFAULT_SPORTS: readonly FooterSport[] = [
  { slug: "running", name: "Running" },
  { slug: "basketball", name: "Basketball" },
  { slug: "football", name: "Football" },
  { slug: "gym", name: "Gym" },
  { slug: "sneakers", name: "Sneakers" },
  { slug: "accessories", name: "Accessories" },
];

/** At most this many links, so a long category list does not stretch the footer. */
export const MAX_FOOTER_SPORTS = 8;

/**
 * The "Sports" links in the footer: the categories that have products, in the store's order.
 * An empty or failed answer keeps the default list, so the column is never empty.
 */
export function footerSports(categories: readonly CategorySummary[] | null): readonly FooterSport[] {
  const withProducts = (categories ?? [])
    .filter((category) => category.productCount > 0 && category.slug.trim())
    .map(({ slug, name }) => ({ slug, name }));
  if (withProducts.length === 0) return DEFAULT_SPORTS;
  return withProducts.slice(0, MAX_FOOTER_SPORTS);
}
