/** SCRUM-38. One product on the sales manager's price list, as GET /api/staff/pricing sends it. */
export interface PricingProduct {
  id: string;
  name: string;
  model: string;
  category: string;
  stock: number;
  isActive: boolean;
  price: number;
  discountRate: number;
  salePrice: number;
  cost: number | null;
}

export interface PricingChange {
  price?: number;
  discountRate?: number;
}

/** What the manager typed in a row. A missing field still shows the saved value. */
export interface PricingDraft {
  price?: string;
  discountRate?: string;
}

export const MIN_PRICE = 0.01;
export const MAX_PRICE = 1_000_000;
/** The API refuses 100%: a free product cannot go through checkout. */
export const MAX_DISCOUNT_RATE = 99;

const TWO_DECIMALS = /^\d+(\.\d{1,2})?$/;

function parseAmount(text: string, min: number, max: number): number | null {
  const trimmed = text.trim();
  if (!TWO_DECIMALS.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= min && value <= max ? value : null;
}

/** A list price from 0.01 to 1,000,000 with at most two decimals, or null. */
export const parsePrice = (text: string) => parseAmount(text, MIN_PRICE, MAX_PRICE);

/** A discount from 0 to 99 percent with at most two decimals, or null. */
export const parseDiscountRate = (text: string) => parseAmount(text, 0, MAX_DISCOUNT_RATE);

/**
 * The price the customer pays. Same rule as the backend's applyDiscount and the wishlist notice
 * trigger: whole cents times retained basis points, rounded half up once.
 */
export function salePrice(price: number, discountRate: number): number {
  const listCents = Math.round(price * 100);
  const retainedBasisPoints = 10_000 - Math.round(discountRate * 100);
  return Math.floor((listCents * retainedBasisPoints + 5_000) / 10_000) / 100;
}

export const formatPriceInput = (price: number) => price.toFixed(2);
export const formatRateInput = (rate: number) => String(Number(rate.toFixed(2)));

export interface RowState {
  priceText: string;
  rateText: string;
  price: number | null;
  discountRate: number | null;
  valid: boolean;
  /** Only the fields that differ from the saved product, or null when nothing changed. */
  change: PricingChange | null;
  canSave: boolean;
  /** The sale price for the typed values, or null while one of them is invalid. */
  preview: number | null;
}

export function rowState(product: PricingProduct, draft: PricingDraft = {}): RowState {
  const priceText = draft.price ?? formatPriceInput(product.price);
  const rateText = draft.discountRate ?? formatRateInput(product.discountRate);
  const price = parsePrice(priceText);
  const discountRate = parseDiscountRate(rateText);
  const valid = price !== null && discountRate !== null;

  const change: PricingChange = {};
  if (price !== null && price !== product.price) change.price = price;
  if (discountRate !== null && discountRate !== product.discountRate) change.discountRate = discountRate;
  const changed = Object.keys(change).length > 0;

  return {
    priceText,
    rateText,
    price,
    discountRate,
    valid,
    change: changed ? change : null,
    canSave: valid && changed,
    preview: valid ? salePrice(price, discountRate) : null,
  };
}

/** Case-insensitive match on the product name or model. */
export function matchesSearch(product: Pick<PricingProduct, "name" | "model">, search: string): boolean {
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  return product.name.toLowerCase().includes(needle) || product.model.toLowerCase().includes(needle);
}

/** The toast after a save. Only an active product with a discount notifies wishlist owners. */
export function savedMessage(change: PricingChange, saved: readonly PricingProduct[]): string {
  const several = saved.length > 1;
  if (change.discountRate === undefined) return several ? "Prices saved." : "Price saved.";
  if (change.discountRate === 0) {
    return several ? `Discount removed from ${saved.length} products.` : "Discount removed.";
  }
  if (!saved.some((product) => product.isActive)) return "Discount saved.";
  return several
    ? "Discount saved. Customers with these products in their wishlist were notified."
    : "Discount saved. Customers with this product in their wishlist were notified.";
}
