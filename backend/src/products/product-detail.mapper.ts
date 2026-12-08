import { catalogueId } from '../common/id.js';
import type {
  WarrantyStatus,
  ReviewStatus,
} from '../generated/prisma/enums.js';
import {
  applyDiscount,
  type DecimalLike,
  roundToCents,
  toNumber,
} from '../common/money.js';
import type {
  ProductDetailResponse,
  ProductGalleryImageResponse,
  ProductImageVariants,
  ProductReviewResponse,
  ProductSummaryResponse,
  WarrantyStatusLabel,
} from './product-detail.types.js';

export interface ProductPrimaryImageRow {
  thumbWidth: number | null;
  cardWidth: number | null;
  width: number;
  thumbUrl: string;
  cardUrl: string;
  fullUrl: string;
  isPrimary?: boolean;
}

export interface ProductGalleryImageRow extends ProductPrimaryImageRow {
  id: bigint;
  altText: string | null;
  sortOrder: number;
  isPrimary: boolean;
  height: number;
  sizeBytes: number;
}

/** The product columns every customer-facing product response needs (see PRODUCT_SUMMARY_SELECT). */
export interface ProductSummaryRow {
  id: bigint;
  name: string;
  model: string;
  serialNumber: string;
  description: string;
  stockQuantity: number;
  variants?: { id: bigint; size: string | null; stockQuantity: number }[];
  price: DecimalLike;
  discountRate: DecimalLike;
  warrantyStatus: WarrantyStatus;
  warrantyTerm: string;
  distributor: string;
  imageUrl: string | null;
  images?: ProductPrimaryImageRow[];
  popularity: number;
  averageRating: DecimalLike;
  reviewCount: number;
  category: { name: string; slug: string };
}

/** The product row with the relations the detail page needs (see ProductDetailService). */
export interface ProductDetailRow extends ProductSummaryRow {
  images?: ProductGalleryImageRow[];
  reviews: ProductReviewRow[];
}

export interface ProductReviewRow {
  id: bigint;
  rating: number;
  comment: string | null;
  commentStatus: ReviewStatus;
  createdAt: Date;
  moderatedAt: Date | null;
  user: { fullName: string };
}

const WARRANTY_LABELS: Record<WarrantyStatus, WarrantyStatusLabel> = {
  active: 'Active',
  expired: 'Expired',
  not_applicable: 'Not applicable',
};

/** "Jamie Taylor" -> "Jamie T." so other shoppers never see a full name. */
export function shortAuthorName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Verified buyer';
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

export function toReviewResponse(row: ProductReviewRow): ProductReviewResponse {
  return {
    id: row.id.toString(),
    rating: row.rating,
    comment: row.comment ?? '',
    author: shortAuthorName(row.user.fullName),
    createdAt: row.createdAt.toISOString(),
    publishedAt: (row.moderatedAt ?? row.createdAt).toISOString(),
  };
}

const CLOTHING_SIZES = ['XS', 'S', 'M', 'L', 'XL'];

export function toProductSizes(
  variants?: { id: bigint; size: string | null; stockQuantity: number }[],
): { id: string; size: string; stock: number }[] {
  const sizes = (variants ?? []).flatMap(({ id, size, stockQuantity }) =>
    size === null ? [] : [{ id: id.toString(), size, stock: stockQuantity }],
  );
  sizes.sort((a, b) => {
    const aIndex = CLOTHING_SIZES.indexOf(a.size);
    const bIndex = CLOTHING_SIZES.indexOf(b.size);
    return aIndex !== -1 && bIndex !== -1
      ? aIndex - bIndex
      : a.size.localeCompare(b.size, 'en', { numeric: true });
  });
  return sizes;
}

/** One product card in the shop list (SCRUM-13) and the top half of the detail page (SCRUM-14). */
export function toProductSummary(
  row: ProductSummaryRow,
): ProductSummaryResponse {
  const listPrice = toNumber(row.price);
  const discountRate = toNumber(row.discountRate);
  const price = applyDiscount(listPrice, discountRate);
  const primary =
    row.images?.find((img) => img.isPrimary) ?? row.images?.[0] ?? null;

  const sizes = toProductSizes(row.variants);
  return {
    id: catalogueId(row.id),
    name: row.name,
    model: row.model,
    serial: row.serialNumber,
    description: row.description,
    category: row.category.name,
    categorySlug: row.category.slug,
    price,
    ...(discountRate > 0 ? { oldPrice: roundToCents(listPrice) } : {}),
    discountRate,
    stock: row.stockQuantity,
    ...(sizes.length ? { sizes } : {}),
    inStock: row.stockQuantity > 0,
    warrantyStatus: WARRANTY_LABELS[row.warrantyStatus],
    warranty: row.warrantyTerm,
    distributor: row.distributor,
    image: primary?.fullUrl ?? row.imageUrl,
    ...(primary ? { imageVariants: toProductVariants(primary) } : {}),
    popularity: row.popularity,
    rating: toNumber(row.averageRating),
    reviews: row.reviewCount,
  };
}

export function toProductVariants(
  image: ProductPrimaryImageRow,
): ProductImageVariants {
  return {
    thumb: image.thumbUrl,
    card: image.cardUrl,
    full: image.fullUrl,
    thumbWidth: image.thumbWidth,
    cardWidth: image.cardWidth,
    fullWidth: image.width,
  };
}

export function toGalleryImageResponse(
  image: ProductGalleryImageRow,
): ProductGalleryImageResponse {
  return {
    id: catalogueId(image.id),
    thumbWidth: image.thumbWidth,
    cardWidth: image.cardWidth,
    thumbUrl: image.thumbUrl,
    cardUrl: image.cardUrl,
    fullUrl: image.fullUrl,
    altText: image.altText,
    sortOrder: image.sortOrder,
    isPrimary: image.isPrimary,
    width: image.width,
    height: image.height,
    sizeBytes: image.sizeBytes,
  };
}

export function toProductDetail(row: ProductDetailRow): ProductDetailResponse {
  const images = row.images?.map(toGalleryImageResponse) ?? [];
  return {
    ...toProductSummary(row),
    ...(images.length > 0 ? { images } : {}),
    // Comments stay hidden until a product manager approves them (feature 5).
    comments: row.reviews
      .filter(
        (review) =>
          review.commentStatus === 'approved' &&
          (review.comment ?? '').trim() !== '',
      )
      .map(toReviewResponse),
  };
}
