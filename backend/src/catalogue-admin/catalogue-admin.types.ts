import type { WarrantyStatus } from '../generated/prisma/enums.js';

/** One product as the product manager's table shows it, archived ones included. */
export interface StaffProduct {
  id: number | string;
  sku: string;
  name: string;
  model: string;
  serialNumber: string;
  description: string;
  categoryId: number | string;
  categoryName: string;
  /** List price, before any discount. */
  price: number;
  /** What the store paid. Null when it was not entered. */
  cost: number | null;
  stock: number;
  sizes?: { id: string; size: string; stock: number }[];
  warrantyStatus: WarrantyStatus;
  warrantyTerm: string;
  distributor: string;
  imageUrl: string | null;
  /** False once the product is archived (removed from the shop). */
  isActive: boolean;
}

/** One category as the product manager sees it, archived ones included. */
export interface StaffCategory {
  id: number | string;
  name: string;
  slug: string;
  description: string | null;
  isActive: boolean;
  /** Products still for sale in this category. Only an empty category can be archived. */
  activeProductCount: number;
}
