import { ApiError, apiFetch } from "../lib/api";
import { supabase } from "../lib/supabase";
import type { Product, ProductGalleryImage } from "../types/models";
import { postForm } from "./supportUpload";

const API_URL = import.meta.env.VITE_API_URL || "/api";

export const MAX_CATALOGUE_IMAGE_BYTES = 5 * 1024 * 1024;
export const CATALOGUE_IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp"]);
export const CATALOGUE_IMAGE_ACCEPT = ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp";

export interface CategoryImageResult {
  categoryId: Product["id"];
  image: string | null;
  imageVariants?: { card: string; full: string; cardWidth: number; fullWidth: number };
}

/** Client-side pre-check matching the backend's 5 MB and JPG/PNG/WebP rules. */
export function validateCatalogueImageFile(file: File): string | null {
  if (file.size === 0) return `"${file.name}" is empty.`;
  if (file.size > MAX_CATALOGUE_IMAGE_BYTES) {
    return `"${file.name}" is too large. Catalogue images can be at most 5 MB.`;
  }
  const ext = file.name.includes(".")
    ? file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase()
    : "";
  if (!CATALOGUE_IMAGE_EXTENSIONS.has(ext)) {
    return `"${file.name}" is not supported. Choose a JPG, PNG or WebP image.`;
  }
  return null;
}

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new ApiError(401, "Your session has ended. Please log in again.");
  return { Authorization: `Bearer ${data.session.access_token}` };
}

function readUploadError(status: number, body: unknown): ApiError {
  if (body && typeof body === "object" && "message" in body) {
    const message = (body as { message?: string | string[] }).message;
    if (Array.isArray(message) && message.length > 0) {
      return new ApiError(status, message.join(". "));
    }
    if (typeof message === "string" && message.trim()) {
      return new ApiError(status, message);
    }
  }
  return new ApiError(status, `Upload failed (${status}).`);
}

/** Uploads one product image strictly through NestJS (magic-byte, size and WebP checks run server-side). */
export async function uploadProductImage(
  productId: Product["id"],
  file: File,
  options: {
    altText?: string;
    isPrimary?: boolean;
    onProgress?: (fraction: number | null) => void;
  } = {},
): Promise<ProductGalleryImage> {
  const localProblem = validateCatalogueImageFile(file);
  if (localProblem) throw new ApiError(400, localProblem);

  const form = new FormData();
  form.append("file", file, file.name);
  if (options.altText?.trim()) form.append("altText", options.altText.trim());
  if (options.isPrimary !== undefined) form.append("isPrimary", String(options.isPrimary));

  const answer = await postForm(
    `${API_URL}/staff/products/${encodeURIComponent(String(productId))}/images`,
    form,
    await authHeaders(),
    options.onProgress ?? (() => undefined),
  );
  if (answer.status < 200 || answer.status > 299) {
    throw readUploadError(answer.status, answer.body);
  }
  return answer.body as ProductGalleryImage;
}

export function updateProductImage(
  productId: Product["id"],
  imageId: ProductGalleryImage["id"],
  changes: { isPrimary?: true; sortOrder?: number; altText?: string | null },
): Promise<ProductGalleryImage> {
  return apiFetch<ProductGalleryImage>(
    `/staff/products/${encodeURIComponent(String(productId))}/images/${encodeURIComponent(String(imageId))}`,
    { method: "PATCH", body: changes },
  );
}

export function deleteProductImage(
  productId: Product["id"],
  imageId: ProductGalleryImage["id"],
): Promise<{ deletedId: Product["id"]; productImageUrl: string | null }> {
  return apiFetch<{ deletedId: Product["id"]; productImageUrl: string | null }>(
    `/staff/products/${encodeURIComponent(String(productId))}/images/${encodeURIComponent(String(imageId))}`,
    { method: "DELETE" },
  );
}

/** Uploads or replaces a category photo strictly through NestJS. */
export async function uploadCategoryImage(
  categoryId: Product["id"],
  file: File,
  onProgress?: (fraction: number | null) => void,
): Promise<CategoryImageResult> {
  const localProblem = validateCatalogueImageFile(file);
  if (localProblem) throw new ApiError(400, localProblem);

  const form = new FormData();
  form.append("file", file, file.name);

  const answer = await postForm(
    `${API_URL}/staff/categories/${encodeURIComponent(String(categoryId))}/image`,
    form,
    await authHeaders(),
    onProgress ?? (() => undefined),
  );
  if (answer.status < 200 || answer.status > 299) {
    throw readUploadError(answer.status, answer.body);
  }
  return answer.body as CategoryImageResult;
}

export function deleteCategoryImage(
  categoryId: Product["id"],
): Promise<CategoryImageResult> {
  return apiFetch<CategoryImageResult>(
    `/staff/categories/${encodeURIComponent(String(categoryId))}/image`,
    { method: "DELETE" },
  );
}
