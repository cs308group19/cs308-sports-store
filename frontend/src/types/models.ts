export type Role = "Customer" | "Product Manager" | "Sales Manager" | "Support Agent";
/** Category names come from the database (GET /api/categories), so any name is allowed. */
export type Category = string;
export type OrderStatus = "Processing" | "In transit" | "Delivered";

export interface ProductImageVariants {
  thumbWidth?: number | null;
  cardWidth?: number | null;
  fullWidth?: number;
  thumb: string;
  card: string;
  full: string;
}

export interface ProductGalleryImage {
  id: number | string;
  thumbWidth?: number | null;
  cardWidth?: number | null;
  thumbUrl: string;
  cardUrl: string;
  fullUrl: string;
  altText: string | null;
  sortOrder: number;
  isPrimary: boolean;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface ProductSize {
  id: string;
  size: string;
  stock: number;
}

export interface Product {
  id: number | string;
  name: string;
  category: Category;
  categorySlug?: string;
  sizes?: ProductSize[];
  price: number;
  oldPrice?: number;
  rating: number;
  reviews: number;
  stock: number;
  popularity: number;
  image: string;
  imageVariants?: ProductImageVariants;
  images?: ProductGalleryImage[];
  hasUploadedImage?: boolean;
  model: string;
  serial: string;
  warranty: string;
  distributor: string;
  description: string;
  cost?: number;
  warrantyStatus: "Active" | "Expired" | "Not applicable";
}

export interface ProductComment {
  id: string;
  rating: number;
  comment: string;
  author: string;
  createdAt: string;
  publishedAt?: string;
}

/** A cart line as GET /api/cart and /api/me/cart return it (backend/src/cart/cart.view.ts). */
export interface CartViewItem {
  variantId?: string;
  size?: string;
  needsSize?: boolean;
  productId: string;
  name: string;
  model?: string | null;
  listPrice?: number;
  discountRate?: number;
  price: number;
  imageUrl: string | null;
  imageVariants?: ProductImageVariants;
  stock: number;
  quantity: number;
  lineTotal: number;
}

export interface CartView {
  items: CartViewItem[];
  total: number;
}
