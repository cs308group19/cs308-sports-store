import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CatalogueImageUploader } from "../../components/product-manager/CatalogueImageUploader";
import { Button } from "../../components/ui/Button";
import { ProductImage } from "../../components/ui/ProductImage";
import { Skeleton } from "../../components/ui/Skeleton";
import { ApiError } from "../../lib/api";
import {
  deleteCategoryImage,
  deleteProductImage,
  updateProductImage,
  uploadCategoryImage,
  uploadProductImage,
} from "../../services/catalogueMediaApi";
import { cataloguePhoto } from "../../services/cataloguePhoto";
import {
  type CategorySummary,
  fetchCategories,
  fetchProductDetail,
  fetchProducts,
  type ProductDetail,
} from "../../services/productApi";
import type { Product, ProductGalleryImage } from "../../types/models";
import type { CataloguePanelProps } from "./ProductManagement";

type Tab = "products" | "categories";

export function CatalogueMedia({ notify, busy, runMutation }: CataloguePanelProps) {
  const [tab, setTab] = useState<Tab>("products");
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<Product["id"] | null>(null);
  const [detail, setDetail] = useState<ProductDetail | null>(null);
  const [detailFailed, setDetailFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);

  const mounted = useRef(false);
  const loadVersion = useRef(0);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      loadVersion.current += 1;
    };
  }, []);

  const loadCatalogue = useCallback(async () => {
    if (!mounted.current) return;
    const version = ++loadVersion.current;
    setLoading(true);
    setDetail(null);
    setError(null);
    try {
      const [productList, categoryList] = await Promise.all([
        fetchProducts(),
        fetchCategories(),
      ]);
      if (version !== loadVersion.current) return;
      setProducts(productList);
      setCategories(categoryList);
      setSelectedProductId((current) =>
        productList.some((item) => item.id === current) ? current : productList[0]?.id ?? null,
      );
    } catch (caught) {
      if (version !== loadVersion.current) return;
      setError(
        caught instanceof ApiError ? caught.message : "Could not load catalogue media.",
      );
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalogue();
  }, [loadCatalogue]);

  // A catalogue refresh after a write also refreshes the current gallery.
  // Discard responses for a previous selection, including late failures.
  useEffect(() => {
    if (selectedProductId === null) return;
    let current = true;
    setDetail(null);
    setDetailFailed(false);
    fetchProductDetail(selectedProductId)
      .then((result) => {
        if (!current) return;
        if (result.id === selectedProductId) setDetail(result);
        else setDetailFailed(true);
      })
      .catch(() => {
        if (current) setDetailFailed(true);
      });
    return () => {
      current = false;
    };
  }, [selectedProductId, products, retry]);

  const selectedDetail = detail?.id === selectedProductId ? detail : null;

  const handleProductUpload = (file: File) => runMutation(async () => {
    if (!selectedDetail) return;
    setBusyKey(`product-${selectedDetail.id}`);
    setProgress(0);
    try {
      await uploadProductImage(selectedDetail.id, file, {
        altText: selectedDetail.name,
        onProgress: setProgress,
      });
      notify("Product photo uploaded.");
      await loadCatalogue();
    } finally {
      setBusyKey(null);
      setProgress(null);
    }
  });

  const handleSetPrimary = (image: ProductGalleryImage) => runMutation(async () => {
    if (!selectedDetail) return;
    setBusyKey(`primary-${image.id}`);
    try {
      await updateProductImage(selectedDetail.id, image.id, { isPrimary: true });
      notify("Primary product photo updated.");
      await loadCatalogue();
    } catch (caught) {
      notify(caught instanceof ApiError ? caught.message : "Could not update photo.", "warning");
    } finally {
      setBusyKey(null);
    }
  });

  const handleDeleteProductImage = (image: ProductGalleryImage) => runMutation(async () => {
    if (!selectedDetail) return;
    setBusyKey(`delete-${image.id}`);
    try {
      const res = await deleteProductImage(selectedDetail.id, image.id);
      notify(
        res.productImageUrl
          ? "Photo removed."
          : "Photo removed. Using the default photo.",
      );
      await loadCatalogue();
    } catch (caught) {
      notify(caught instanceof ApiError ? caught.message : "Could not remove photo.", "warning");
    } finally {
      setBusyKey(null);
    }
  });

  const handleCategoryUpload = (category: CategorySummary, file: File) => runMutation(async () => {
    setBusyKey(`category-${category.id}`);
    setProgress(0);
    try {
      await uploadCategoryImage(category.id, file, setProgress);
      notify(`${category.name} photo uploaded.`);
      await loadCatalogue();
    } finally {
      setBusyKey(null);
      setProgress(null);
    }
  });

  const handleCategoryDelete = (category: CategorySummary) => runMutation(async () => {
    setBusyKey(`category-del-${category.id}`);
    try {
      await deleteCategoryImage(category.id);
      notify(`${category.name} photo reset to default.`);
      await loadCatalogue();
    } catch (caught) {
      notify(caught instanceof ApiError ? caught.message : "Could not remove category photo.", "warning");
    } finally {
      setBusyKey(null);
    }
  });

  return (
    <>
      <div className="pm-media-tabs" role="tablist" aria-label="Media sections">
        <button
          type="button"
          role="tab"
          disabled={busy}
          aria-selected={tab === "products"}
          className={tab === "products" ? "active" : undefined}
          onClick={() => setTab("products")}
        >
          Product photos ({products.length})
        </button>
        <button
          type="button"
          role="tab"
          disabled={busy}
          aria-selected={tab === "categories"}
          className={tab === "categories" ? "active" : undefined}
          onClick={() => setTab("categories")}
        >
          Category photos ({categories.length})
        </button>
      </div>

      {error && (
        <div className="panel" role="alert">
          <p>{error}</p>
          <Button type="button" onClick={() => void loadCatalogue()}>
            Try again
          </Button>
        </div>
      )}

      {loading && !error && (
        <div className="panel">
          <Skeleton style={{ height: 180 }} />
        </div>
      )}

      {!loading && !error && tab === "products" && (
        <div className="pm-media-layout">
          <aside className="panel pm-media-list" aria-label="Products">
            {products.map((product) => (
              <button
                key={String(product.id)}
                type="button"
                className={`pm-media-row${selectedProductId === product.id ? " active" : ""}`}
                disabled={busy}
                onClick={() => setSelectedProductId(product.id)}
              >
                <ProductImage
                  src={product.image}
                  variants={product.imageVariants}
                  fallbackSrc={cataloguePhoto(product.model)}
                  sizes="48px"
                  alt=""
                  width="48"
                  height="48"
                />
                <span>
                  <b>{product.name}</b>
                  <small>
                    {product.model} ·{" "}
                    {product.hasUploadedImage ? "Uploaded" : "Default photo"}
                  </small>
                </span>
              </button>
            ))}
          </aside>

          <section className="panel pm-media-detail" aria-label="Selected product photos">
            {selectedProductId === null ? (
              <p>No products available.</p>
            ) : detailFailed ? (
              <div role="alert">
                <p>Could not load product photos.</p>
                <Button type="button" onClick={() => setRetry((value) => value + 1)}>
                  Try again
                </Button>
              </div>
            ) : !selectedDetail ? (
              <Skeleton style={{ height: 220 }} />
            ) : (
              <>
                <div className="pm-media-head">
                  <div>
                    <h2>{selectedDetail.name}</h2>
                    <small>
                      Model {selectedDetail.model} ·{" "}
                      {selectedDetail.hasUploadedImage
                        ? `${selectedDetail.images?.length ?? 1} uploaded`
                        : "Using the default photo"}
                    </small>
                  </div>
                </div>

                <CatalogueImageUploader
                  label="Upload product photo"
                  busy={busyKey === `product-${selectedDetail.id}`}
                  disabled={busy}
                  progress={progress}
                  onUpload={handleProductUpload}
                />

                {selectedDetail.images && selectedDetail.images.length > 0 ? (
                  <div className="pm-gallery-grid">
                    {selectedDetail.images.map((image) => (
                      <article className="pm-gallery-card" key={String(image.id)}>
                        <ProductImage
                          src={image.cardUrl}
                          fallbackSrc={cataloguePhoto(selectedDetail.model)}
                          alt={image.altText || selectedDetail.name}
                          width="220"
                          height="220"
                        />
                        <div className="pm-gallery-meta">
                          <span>
                            {image.isPrimary ? <strong>Primary</strong> : "Gallery"} ·{" "}
                            {image.width}×{image.height}
                          </span>
                          <div className="pm-gallery-actions">
                            {!image.isPrimary && (
                              <Button
                                type="button"
                                variant="outline"
                                disabled={busy}
                                onClick={() => void handleSetPrimary(image)}
                              >
                                Make primary
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="outline"
                              disabled={busy}
                              onClick={() => void handleDeleteProductImage(image)}
                            >
                              Remove
                            </Button>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="pm-fallback-preview">
                    <ProductImage
                      src={cataloguePhoto(selectedDetail.model)}
                      alt={selectedDetail.name}
                      width="160"
                      height="160"
                    />
                    <p>Upload a photo to replace the default image.</p>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {!loading && !error && tab === "categories" && (
        <div className="pm-category-grid">
          {categories.map((category) => {
            const builtIn = `/images/category-${category.slug}.webp`;
            const hasUploaded = Boolean(category.image?.trim());
            return (
              <article className="panel pm-category-card" key={String(category.id)}>
                <img
                  src={hasUploaded ? category.image! : builtIn}
                  alt={category.name}
                  width="400"
                  height="267"
                  loading="lazy"
                  decoding="async"
                />
                <div className="pm-category-body">
                  <h3>{category.name}</h3>
                  <small>
                    /{category.slug} · {hasUploaded ? "Uploaded" : "Default photo"}
                  </small>
                  <CatalogueImageUploader
                    label={hasUploaded ? "Replace photo" : "Upload category photo"}
                    busy={busyKey === `category-${category.id}`}
                    disabled={busy}
                    progress={progress}
                    onUpload={(file) => handleCategoryUpload(category, file)}
                  />
                  {hasUploaded && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void handleCategoryDelete(category)}
                    >
                      Restore default photo
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
