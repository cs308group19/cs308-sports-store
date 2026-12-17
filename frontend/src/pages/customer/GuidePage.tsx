import { useEffect, useState } from "react";
import { type Guide, guides } from "../../content/guides";
import type { Product } from "../../types/models";
import { fetchProducts } from "../../services/productApi";
import { Button } from "../../components/ui/Button";
import { ProductCard } from "../../components/ui/ProductCard";
import { SkeletonCards } from "../../components/ui/Skeleton";
import { guidePicks } from "../../utils/guidePicks";

/** SCRUM-134. One guide from the home page, with the products it talks about. */
export function GuidePage({
  guide,
  openGuide,
  openCategory,
  openProduct,
  addToCart,
  backToGuides,
}: {
  guide: Guide;
  openGuide: (slug: string) => void;
  openCategory: (slug: string) => void;
  openProduct: (p: Product) => void;
  addToCart: (p: Product) => void;
  backToGuides: () => void;
}) {
  const [picks, setPicks] = useState<Product[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    const previous = document.title;
    document.title = `${guide.title} · RALLY`;
    return () => {
      document.title = previous;
    };
  }, [guide.title]);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    fetchProducts({ category: guide.category })
      .then((products) => {
        if (cancelled) return;
        setPicks(guidePicks(products, guide.picks));
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [guide.category, guide.picks]);

  const others = guides.filter((other) => other.slug !== guide.slug);

  return (
    <div className="page guide-page">
      <article className="guide">
        <button className="back-link" onClick={backToGuides}>
          ← Back to guides
        </button>
        <div className="journal-photo guide-photo">
          <img src={guide.image} alt="" width="1600" height="1067" fetchPriority="high" />
          <span className="journal-tag">{guide.tag}</span>
        </div>
        <h1>{guide.title}</h1>
        <p className="guide-meta">{`${guide.readTime} · Guide · RALLY`}</p>
        <p className="guide-intro">{guide.intro}</p>
        {guide.sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            <p>{section.body}</p>
          </section>
        ))}
        <aside className="guide-tip">
          <p>
            <b>Tip:</b> {guide.tip}
          </p>
        </aside>

        {status !== "failed" && (status === "loading" || picks.length > 0) && (
          <section className="guide-shop">
            <h2>Shop the guide</h2>
            <div className="product-grid guide-picks">
              {status === "loading" ? (
                <SkeletonCards count={3} label="Loading products" />
              ) : (
                picks.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    openProduct={openProduct}
                    addToCart={addToCart}
                    compact
                  />
                ))
              )}
            </div>
          </section>
        )}
        <Button variant="outline" className="guide-shop-all" onClick={() => openCategory(guide.category)}>
          {`Shop all ${guide.category}`}
        </Button>

        <section className="guide-sources">
          <h2>Sources</h2>
          <ul>
            {guide.sources.map((source) => (
              <li key={source.url}>
                <a href={source.url} target="_blank" rel="noopener noreferrer">
                  {`${source.publisher}: ${source.title}`}
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section className="guide-more">
          <h2>More guides</h2>
          <div className="guide-more-grid">
            {others.map((other) => (
              <button key={other.slug} className="journal-card" onClick={() => openGuide(other.slug)}>
                <span className="journal-photo">
                  <img src={other.image} alt="" width="1600" height="1067" loading="lazy" />
                  <span className="journal-tag">{other.tag}</span>
                </span>
                <b>{other.title}</b>
              </button>
            ))}
          </div>
        </section>
      </article>
    </div>
  );
}
