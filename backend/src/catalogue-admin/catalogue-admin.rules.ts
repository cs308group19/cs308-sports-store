import { normalizeCategoryName } from '../catalogue/catalogue.rules.js';

/**
 * The URL slug of a new category: "Gym & Fitness" becomes "gym-fitness". Letters with accents are
 * reduced to their base letter, so "Koşu" becomes "kosu". Returns null when nothing usable is
 * left, for example for a name made only of symbols.
 */
export function slugFromCategoryName(name: string): string | null {
  const slug = normalizeCategoryName(name)
    .replace(/ı/g, 'i')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? null : slug;
}

/**
 * The smallest stock a product must have now for `change` to be applied without going below 0.
 * Adding stock needs nothing; taking 5 away needs at least 5.
 */
export function minimumStockFor(change: number): number {
  return change < 0 ? -change : 0;
}
