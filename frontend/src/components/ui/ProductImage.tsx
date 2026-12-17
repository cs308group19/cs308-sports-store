import { useEffect, useState, type Ref } from "react";
import type { ProductImageVariants } from "../../types/models";
import { PHOTO_UNAVAILABLE } from "../../services/productPhotos";

export interface ProductImageProps {
  src: string;
  variants?: ProductImageVariants;
  /** Built-in photo used when an uploaded CDN URL fails to load. */
  fallbackSrc?: string;
  sizes?: string;
  alt: string;
  width?: number | string;
  height?: number | string;
  /** Use "high" for above-the-fold hero / detail photos; defaults to lazy + async. */
  priority?: "high" | "auto";
  className?: string;
  draggable?: boolean;
  ref?: Ref<HTMLImageElement>;
  onDoubleClick?: () => void;
}

// Small originals can produce several variants of the same width. Keep the
// highest quality one, and omit srcset when no real choice remains.
export function buildImageSrcSet(
  candidates: [url: string, width: number | null | undefined][],
): string | undefined {
  const byWidth = new Map<number, string>();
  for (const [url, width] of candidates) {
    if (width && width > 0) byWidth.set(width, url);
  }
  if (byWidth.size < 2) return undefined;
  return Array.from(byWidth, ([width, url]) => `${url} ${width}w`).join(", ");
}

export function buildProductSrcSet(variants?: ProductImageVariants): string | undefined {
  if (!variants) return undefined;
  return buildImageSrcSet([
    [variants.thumb, variants.thumbWidth],
    [variants.card, variants.cardWidth],
    [variants.full, variants.fullWidth],
  ]);
}

/**
 * Standardized product image with responsive WebP srcSet, LCP priority hints, and a two-stage
 * fallback chain: uploaded URL -> built-in catalogue model photo -> photo-unavailable.svg.
 */
export function ProductImage({
  src,
  variants,
  fallbackSrc,
  sizes,
  alt,
  width,
  height,
  priority = "auto",
  className,
  draggable,
  ref,
  onDoubleClick,
}: ProductImageProps) {
  const [stage, setStage] = useState<0 | 1 | 2>(0);

  useEffect(() => {
    setStage(0);
  }, [src, fallbackSrc, variants?.thumb, variants?.card, variants?.full]);

  const primarySrc =
    variants ? (priority === "high" ? variants.full : variants.card) : src;
  const effectiveSrc =
    stage === 0
      ? primarySrc || fallbackSrc || PHOTO_UNAVAILABLE
      : stage === 1
        ? fallbackSrc || PHOTO_UNAVAILABLE
        : PHOTO_UNAVAILABLE;
  const effectiveSrcSet = stage === 0 ? buildProductSrcSet(variants) : undefined;

  const handleError = () => {
    setStage((current) => {
      if (current === 0) {
        if (fallbackSrc && fallbackSrc !== primarySrc) return 1;
        return 2;
      }
      if (current === 1) return 2;
      return current;
    });
  };

  return (
    <img
      ref={ref}
      onDoubleClick={onDoubleClick}
      src={effectiveSrc}
      srcSet={effectiveSrcSet}
      sizes={effectiveSrcSet ? sizes : undefined}
      alt={alt}
      width={width}
      height={height}
      loading={priority === "high" ? "eager" : "lazy"}
      decoding={priority === "high" ? "sync" : "async"}
      fetchPriority={priority === "high" ? "high" : undefined}
      className={className}
      draggable={draggable}
      onError={handleError}
    />
  );
}
