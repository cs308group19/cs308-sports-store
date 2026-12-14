import type { Product } from "../types/models";

/**
 * SCRUM-134. The products under "Shop the guide": the picks whose name matches exactly, in the
 * guide's order, then other in-stock products of the category until there are `count`.
 */
export function guidePicks(products: readonly Product[], picks: readonly string[], count = 3): Product[] {
  const chosen: Product[] = [];
  for (const name of picks) {
    const product = products.find((item) => item.name === name);
    if (product && !chosen.includes(product)) chosen.push(product);
  }
  for (const product of products) {
    if (chosen.length >= count) break;
    if (product.stock > 0 && !chosen.includes(product)) chosen.push(product);
  }
  return chosen.slice(0, count);
}
