import type { Product } from "../types/models";

/** The brands the shop sells. The API has no brand field, so it is read from the product name. */
export const BRANDS = [
  "Nike",
  "Adidas",
  "Puma",
  "Vans",
  "Spalding",
  "Converse",
  "ASICS",
  "New Balance",
  "Wilson",
  "REP Fitness",
] as const;

export type Brand = (typeof BRANDS)[number];

/** The brand a product name starts with, or null for unbranded products. */
export function brandOf(name: string): Brand | null {
  const lower = name.trim().toLowerCase();
  return BRANDS.find((brand) => `${lower} `.startsWith(`${brand.toLowerCase()} `)) ?? null;
}

export interface BrandSummary {
  name: Brand;
  products: Product[];
}

/** Every brand present in the list, the one with the most products first. */
export function brandSummaries(products: readonly Product[]): BrandSummary[] {
  const groups = new Map<Brand, Product[]>();
  for (const product of products) {
    const brand = brandOf(product.name);
    if (!brand) continue;
    const items = groups.get(brand);
    if (items) items.push(product);
    else groups.set(brand, [product]);
  }
  // Preserve the catalogue's brand order for ties.
  return BRANDS.flatMap((name) => {
    const items = groups.get(name);
    return items ? [{ name, products: items }] : [];
  })
    .sort((a, b) => b.products.length - a.products.length);
}
