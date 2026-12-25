import { ApiError, apiFetch } from "../lib/api";
import type { ProductSize } from "../types/models";

export type WarrantyStatus = "active" | "expired" | "not_applicable";

/** One row of GET /api/staff/products (backend/src/catalogue-admin/catalogue-admin.types.ts). */
export interface StaffProduct {
  id: number | string;
  sku: string;
  name: string;
  model: string;
  serialNumber: string;
  description: string;
  categoryId: number | string;
  categoryName: string;
  price: number;
  cost: number | null;
  stock: number;
  sizes?: ProductSize[];
  warrantyStatus: WarrantyStatus;
  warrantyTerm: string;
  distributor: string;
  imageUrl: string | null;
  /** False once the product is archived. */
  isActive: boolean;
}

/** One row of GET /api/staff/categories. */
export interface StaffCategory {
  id: number | string;
  name: string;
  slug: string;
  description: string | null;
  isActive: boolean;
  activeProductCount: number;
}

/** The body of POST /api/staff/products. Only the cost, warranty term and photo are optional. */
export interface NewProduct {
  sku: string;
  name: string;
  model: string;
  serialNumber: string;
  description: string;
  categoryId: string;
  stock: number;
  price: number;
  cost?: number;
  warrantyStatus: WarrantyStatus;
  warrantyTerm?: string;
  distributor: string;
  imageUrl?: string;
}

const productPath = (id: StaffProduct["id"]) =>
  `/staff/products/${encodeURIComponent(String(id))}`;
const categoryPath = (id: StaffCategory["id"]) =>
  `/staff/categories/${encodeURIComponent(String(id))}`;

/** SCRUM-36 and SCRUM-37. Product managers only; the backend answers 403 to every other role. */
export function fetchStaffProducts(): Promise<StaffProduct[]> {
  return apiFetch<StaffProduct[]>("/staff/products");
}

export function createProduct(product: NewProduct): Promise<StaffProduct> {
  return apiFetch<StaffProduct>("/staff/products", { method: "POST", body: product });
}

/** A positive change adds stock, a negative one takes it away. The server keeps it at 0 or more. */
export function changeStock(id: StaffProduct["id"], change: number): Promise<StaffProduct> {
  return apiFetch<StaffProduct>(`${productPath(id)}/stock`, {
    method: "PATCH",
    body: { change },
  });
}

/** Removes the product from the shop. Orders and reviews keep it. */
export function archiveProduct(id: StaffProduct["id"]): Promise<StaffProduct> {
  return apiFetch<StaffProduct>(productPath(id), { method: "DELETE" });
}

export function fetchStaffCategories(): Promise<StaffCategory[]> {
  return apiFetch<StaffCategory[]>("/staff/categories");
}

export function createCategory(name: string, description?: string): Promise<StaffCategory> {
  return apiFetch<StaffCategory>("/staff/categories", {
    method: "POST",
    body: description ? { name, description } : { name },
  });
}

/** Only a category with no active products can be archived; the server says so otherwise. */
export function archiveCategory(id: StaffCategory["id"]): Promise<StaffCategory> {
  return apiFetch<StaffCategory>(categoryPath(id), { method: "DELETE" });
}

/** The server's own message (for example "Stock cannot go below 0 ..."), or a generic one. */
export function catalogueErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return "Something went wrong with the catalogue. Please try again.";
}
