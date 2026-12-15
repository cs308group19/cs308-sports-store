/** GET /api/categories. One entry per category, in the order the store shows them. */
export interface CategoryResponse {
  id: number | string;
  name: string;
  slug: string;
  /** Uploaded category photo URL, or null so the frontend uses /images/category-<slug>.webp. */
  image: string | null;
  imageVariants?: {
    card: string;
    full: string;
  };
  /** Products a customer can see in this category (removed products are not counted). */
  productCount: number;
}
