import { useEffect, useState } from "react";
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
}

export function buildProductSrcSet(variants?: ProductImageVariants): string | undefined {
  if (!variants) return undefined;
  return `${variants.thumb} 300w, ${variants.card} 600w, ${variants.full} 1200w`;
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
        return effectiveSrc === PHOTO_UNAVAILABLE ? 2 : 2;
      }
      if (current === 1) return 2;
      return current;
    });
  };

  return (
    <img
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
