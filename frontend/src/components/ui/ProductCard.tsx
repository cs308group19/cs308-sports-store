import type { Product } from "../../types/models";
import { cataloguePhoto } from "../../services/cataloguePhoto";
import { ProductImage } from "./ProductImage";
import { Stars } from "./Stars";
import { TiltCard } from "./TiltCard";
import { brandOf } from "../../utils/brands";
import { flyToCart } from "../../utils/flyToCart";
import { shortMoney } from "../../utils/format";
import { isLowStock, stockLabel } from "../../utils/stockLabel";

export function ProductCard({
  product,
  openProduct,
  addToCart,
  compact = false,
}: {
  product: Product;
  openProduct: (p: Product) => void;
  addToCart: (p: Product) => void;
  /** The shorter card of the home page row: no rating or stock count. */
  compact?: boolean;
}) {
  const discount = product.oldPrice ? Math.round((1 - product.price / product.oldPrice) * 100) : 0;
  const stockClass = isLowStock(product.stock) ? "low-stock" : product.stock ? "in-stock" : "out-stock";
  const hasSizes = Boolean(product.sizes?.length);
  return (
    <TiltCard className="product-tilt">
      <article className="product-card">
        <button className="product-image" onClick={() => openProduct(product)}>
          <ProductImage
            src={product.image}
            variants={product.imageVariants}
            fallbackSrc={cataloguePhoto(product.model)}
            sizes="(max-width: 640px) 100vw, 320px"
            alt={product.name}
            width="800"
            height="800"
          />
          {discount > 0 && <span className="discount">-{discount}%</span>}
        </button>
        <div className="product-info">
          <span className="product-brand">{brandOf(product.name) ?? product.category}</span>
          <button className="product-title" onClick={() => openProduct(product)}>
            {product.name}
          </button>
          {!compact && (
            <div className="product-meta">
              <Stars rating={product.rating} />
              <span className={stockClass}>{stockLabel(product.stock)}</span>
            </div>
          )}
          <div className="price-row">
            <div>
              <b>{shortMoney(product.price)}</b>
              {product.oldPrice && <s>{shortMoney(product.oldPrice)}</s>}
            </div>
            {compact && !product.stock && <span className="out-stock">Sold out</span>}
            <button
              className="add-button"
              aria-label={product.stock ? (hasSizes ? `Choose a size for ${product.name}` : `Add ${product.name} to cart`) : `${product.name} is out of stock`}
              disabled={!product.stock}
              onClick={(event) => {
                if (hasSizes) {
                  openProduct(product);
                  return;
                }
                addToCart(product);
                flyToCart(event.currentTarget.closest(".product-card")?.querySelector("img"));
              }}
            >
              {hasSizes ? "↗" : "+"}
            </button>
          </div>
        </div>
      </article>
    </TiltCard>
  );
}
