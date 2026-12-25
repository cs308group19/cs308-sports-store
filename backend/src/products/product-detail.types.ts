/** Labels match the frontend's Product type (frontend/src/types/models.ts). */
export type WarrantyStatusLabel = 'Active' | 'Expired' | 'Not applicable';

export interface ProductImageVariants {
  thumbWidth: number | null;
  cardWidth: number | null;
  fullWidth: number;
  thumb: string;
  card: string;
  full: string;
}

export interface ProductGalleryImageResponse {
  id: number | string;
  thumbWidth: number | null;
  cardWidth: number | null;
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

export interface CategoryImageResponse {
  categoryId: number | string;
  image: string | null;
  imageVariants?: {
    cardWidth: number | null;
    fullWidth: number | null;
    card: string;
    full: string;
  };
}

export interface ProductReviewResponse {
  id: string;
  rating: number;
  comment: string;
  author: string;
  createdAt: string;
  publishedAt: string;
}

/**
 * One product as a customer sees it: every property the course requires (feature 9).
 * GET /api/products returns a list of these; GET /api/products/:id adds the comments.
 */
export interface ProductSummaryResponse {
  id: number | string;
  name: string;
  model: string;
  serial: string;
  description: string;
  category: string;
  categorySlug: string;
  /** Price the customer pays today (discount applied). */
  price: number;
  /** List price, only when a discount is active. */
  oldPrice?: number;
  discountRate: number;
  stock: number;
  sizes?: { id: string; size: string; stock: number }[];
  inStock: boolean;
  warrantyStatus: WarrantyStatusLabel;
  warranty: string;
  distributor: string;
  image: string | null;
  imageVariants?: ProductImageVariants;
  popularity: number;
  rating: number;
  reviews: number;
}

/** GET /api/products/:id. */
export interface ProductDetailResponse extends ProductSummaryResponse {
  /** Uploaded product gallery ordered by sort_order; omitted when no images are uploaded. */
  images?: ProductGalleryImageResponse[];
  /** Approved written comments only; ratings without a comment are counted in `rating`. */
  comments: ProductReviewResponse[];
}
