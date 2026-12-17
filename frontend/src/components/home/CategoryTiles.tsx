import type { Product } from "../../types/models";
import type { CategorySummary } from "../../services/productApi";
import { PHOTO_UNAVAILABLE } from "../../services/productPhotos";
import { useReveal } from "../../hooks/useReveal";
import { buildImageSrcSet } from "../ui/ProductImage";
import { SkeletonCards } from "../ui/Skeleton";
import { SectionTitle } from "./SectionTitle";

export function CategoryTiles({
  categories,
  products,
  loading,
  openCategory,
}: {
  categories: CategorySummary[];
  products: Product[];
  loading: boolean;
  openCategory: (slug: string) => void;
}) {
  const reveal = useReveal();

  return (
    <section id="sports" tabIndex={-1} className="home-section sports">
      <SectionTitle title="Pick your game." reveal={reveal} />
      <div className="category-grid">
        {loading && <SkeletonCards count={6} label="Loading categories" />}
        {categories.map((category, index) => {
          const uploaded = category.image?.trim() || "";
          const builtIn = `/images/category-${category.slug}.webp`;
          const src = uploaded || builtIn;
          const srcSet =
            uploaded && category.imageVariants
              ? buildImageSrcSet([
                  [category.imageVariants.card, category.imageVariants.cardWidth],
                  [category.imageVariants.full, category.imageVariants.fullWidth],
                ])
              : undefined;

          return (
            <div key={category.slug} ref={reveal} style={{ "--delay": `${index * 110}ms` } as React.CSSProperties}>
              <button className="category-tile" onClick={() => openCategory(category.slug)}>
                <img
                  src={src}
                  srcSet={srcSet}
                  sizes={srcSet ? "(max-width: 768px) 100vw, 50vw" : undefined}
                  alt=""
                  width="1600"
                  height="1067"
                  loading="lazy"
                  decoding="async"
                  onError={(event) => {
                    const image = event.currentTarget;
                    const step = Number(image.dataset.fallbackStep ?? "0");
                    image.removeAttribute("srcset");
                    // Step 0 -> built-in /images/category-<slug>.webp (when uploaded URL failed)
                    if (step < 1 && uploaded && image.getAttribute("src") !== builtIn) {
                      image.dataset.fallbackStep = "1";
                      image.src = builtIn;
                      return;
                    }
                    // Step 1 -> first product of the category
                    const firstProduct = products.find((p) => p.category === category.name)?.image;
                    if (step < 2 && firstProduct && image.getAttribute("src") !== firstProduct) {
                      image.dataset.fallbackStep = "2";
                      image.src = firstProduct;
                      return;
                    }
                    // Final fallback -> photo-unavailable.svg
                    if (step < 3) {
                      image.dataset.fallbackStep = "3";
                      image.src = PHOTO_UNAVAILABLE;
                    }
                  }}
                />
                <span className="category-shade" />
                <span className="category-line">
                  <strong>{category.name}</strong>
                  <span className="category-shop">Shop {category.name}</span>
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
