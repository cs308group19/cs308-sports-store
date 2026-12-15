import { Button } from "../ui/Button";
import type { Product } from "../../types/models";
import { useReveal } from "../../hooks/useReveal";
import { cataloguePhoto } from "../../services/cataloguePhoto";
import { brandSummaries } from "../../utils/brands";
import { ProductImage } from "../ui/ProductImage";
import { SkeletonCards } from "../ui/Skeleton";
import { SectionTitle } from "./SectionTitle";

const GLOWS = ["rgba(2,151,222,.45)", "rgba(252,115,77,.4)", "rgba(216,57,149,.4)", "rgba(22,130,93,.45)"];

export function BrandTiles({
  products,
  loading,
  openShop,
  openBrand,
  openProduct,
}: {
  products: Product[];
  loading: boolean;
  openShop: () => void;
  openBrand: (brand: string) => void;
  openProduct: (p: Product) => void;
}) {
  const reveal = useReveal();
  const brands = brandSummaries(products);
  if (!loading && brands.length === 0) {
    return (
      <section id="brands" tabIndex={-1} className="home-section brands">
        <SectionTitle title="Brands" reveal={reveal} />
        <p>Brand information is unavailable for this collection.</p>
        <Button onClick={openShop}>Browse all products</Button>
      </section>
    );
  }

  return (
    <section id="brands" tabIndex={-1} className="home-section brands">
      <SectionTitle title="All the names you know." reveal={reveal} />
      <div className="brand-grid">
        {loading && <SkeletonCards count={4} label="Loading brands" />}
        {brands.map((brand, index) => (
          <div key={brand.name} ref={reveal} style={{ "--delay": `${index * 60}ms` } as React.CSSProperties}>
            <article className="brand-tile">
              <span
                className="brand-glow"
                style={{ background: `radial-gradient(circle, ${GLOWS[index % GLOWS.length]}, transparent 65%)` }}
              />
              <button className="brand-open" onClick={() => openBrand(brand.name)}>
                <b>{brand.name}</b>
                <span>
                  {brand.products.length} product{brand.products.length === 1 ? "" : "s"}
                </span>
              </button>
              <span className="brand-thumbs">
                {brand.products.slice(0, 2).map((product) => (
                  <button key={product.id} aria-label={`View ${product.name}`} onClick={() => openProduct(product)}>
                    <ProductImage
                      src={product.image}
                      variants={product.imageVariants}
                      fallbackSrc={cataloguePhoto(product.model)}
                      sizes="62px"
                      alt=""
                      width="62"
                      height="62"
                    />
                  </button>
                ))}
              </span>
            </article>
          </div>
        ))}
      </div>
    </section>
  );
}
