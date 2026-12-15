import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PHOTO_UNAVAILABLE } from "../../services/productPhotos";
import { buildProductSrcSet, ProductImage } from "./ProductImage";

describe("ProductImage", () => {
  const variants = {
    thumb: "https://cdn.example/p-thumb.webp",
    card: "https://cdn.example/p-card.webp",
    full: "https://cdn.example/p-full.webp",
  };

  it("builds responsive srcSet with 300w, 600w and 1200w descriptors", () => {
    expect(buildProductSrcSet(variants)).toBe(
      "https://cdn.example/p-thumb.webp 300w, https://cdn.example/p-card.webp 600w, https://cdn.example/p-full.webp 1200w",
    );
    expect(buildProductSrcSet(undefined)).toBeUndefined();
  });

  it("renders lazy card images with card variant and srcSet", () => {
    const html = renderToStaticMarkup(
      createElement(ProductImage, {
        src: variants.full,
        variants,
        fallbackSrc: "/assets/NK-AF1-WHT.webp",
        sizes: "(max-width: 640px) 100vw, 320px",
        alt: "Nike Air Force 1",
        width: 800,
        height: 800,
      }),
    );
    expect(html).toContain(`src="${variants.card}"`);
    expect(html).toContain("srcSet=");
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
  });

  it("renders high-priority hero/detail images eagerly with full variant", () => {
    const html = renderToStaticMarkup(
      createElement(ProductImage, {
        src: variants.full,
        variants,
        alt: "Nike Air Force 1",
        priority: "high",
      }),
    );
    expect(html).toContain(`src="${variants.full}"`);
    expect(html).toContain('loading="eager"');
    expect(html).toContain('fetchPriority="high"');
  });

  it("falls back to built-in photo or photo-unavailable when src is empty", () => {
    const builtIn = renderToStaticMarkup(
      createElement(ProductImage, {
        src: "",
        fallbackSrc: "/assets/NK-AF1-WHT.webp",
        alt: "Fallback",
      }),
    );
    expect(builtIn).toContain('src="/assets/NK-AF1-WHT.webp"');

    const empty = renderToStaticMarkup(
      createElement(ProductImage, {
        src: "",
        alt: "Missing",
      }),
    );
    expect(empty).toContain(`src="${PHOTO_UNAVAILABLE}"`);
  });
});
