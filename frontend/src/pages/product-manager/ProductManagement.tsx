import { useCallback, useEffect, useState } from "react";
import { DashboardShell } from "../../components/layout/DashboardShell";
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

type Tab = "products" | "categories";

export function ProductManagement({ notify }: { notify: (s: string) => void }) {
  const [tab, setTab] = useState<Tab>("products");
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<Product["id"] | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<ProductDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);

  const loadCatalogue = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [productList, categoryList] = await Promise.all([
        fetchProducts(),
        fetchCategories(),
      ]);
      setProducts(productList);
      setCategories(categoryList);
      setSelectedProductId((current) => current ?? productList[0]?.id ?? null);
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "Could not load catalogue media.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalogue();
  }, [loadCatalogue]);

  const loadSelectedProduct = useCallback(async (id: Product["id"]) => {
    setDetailLoading(true);
    try {
      setSelectedDetail(await fetchProductDetail(id));
    } catch {
      setSelectedDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedProductId !== null) {
      void loadSelectedProduct(selectedProductId);
    }
  }, [selectedProductId, loadSelectedProduct]);

  const handleProductUpload = async (file: File) => {
    if (selectedProductId === null) return;
    setBusyKey(`product-${selectedProductId}`);
    setProgress(0);
    try {
      await uploadProductImage(selectedProductId, file, {
        altText: selectedDetail?.name,
        onProgress: setProgress,
      });
      notify("Product photo uploaded.");
      await Promise.all([loadCatalogue(), loadSelectedProduct(selectedProductId)]);
    } finally {
      setBusyKey(null);
      setProgress(null);
    }
  };

  const handleSetPrimary = async (image: ProductGalleryImage) => {
    if (selectedProductId === null) return;
    setBusyKey(`primary-${image.id}`);
    try {
      await updateProductImage(selectedProductId, image.id, { isPrimary: true });
      notify("Primary product photo updated.");
      await Promise.all([loadCatalogue(), loadSelectedProduct(selectedProductId)]);
    } catch (caught) {
      notify(caught instanceof ApiError ? caught.message : "Could not update photo.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteProductImage = async (image: ProductGalleryImage) => {
    if (selectedProductId === null) return;
    setBusyKey(`delete-${image.id}`);
    try {
      const res = await deleteProductImage(selectedProductId, image.id);
      notify(
        res.productImageUrl
          ? "Photo removed."
          : "Photo removed. Using built-in catalogue fallback.",
      );
      await Promise.all([loadCatalogue(), loadSelectedProduct(selectedProductId)]);
    } catch (caught) {
      notify(caught instanceof ApiError ? caught.message : "Could not remove photo.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleCategoryUpload = async (category: CategorySummary, file: File) => {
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
  };

  const handleCategoryDelete = async (category: CategorySummary) => {
    setBusyKey(`category-del-${category.id}`);
    try {
      await deleteCategoryImage(category.id);
      notify(`${category.name} reverted to built-in photo.`);
      await loadCatalogue();
    } catch (caught) {
      notify(caught instanceof ApiError ? caught.message : "Could not remove category photo.");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <DashboardShell eyebrow="Catalog operations" title="Products & media">
      <div className="pm-media-banner" role="note">
        <span>
          Photo uploads go through the backend API with type/size checks and WebP processing.
          Products and categories without uploaded photos automatically fall back to built-in images.
        </span>
        <small>Full product/category/stock CRUD: SCRUM-36 · SCRUM-37</small>
      </div>

      <div className="pm-media-tabs" role="tablist" aria-label="Media sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "products"}
          className={tab === "products" ? "active" : undefined}
          onClick={() => setTab("products")}
        >
          Product photos ({products.length})
        </button>
        <button
          type="button"
          role="tab"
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
                    {product.hasUploadedImage ? "Uploaded" : "Built-in fallback"}
                  </small>
                </span>
              </button>
            ))}
          </aside>

          <section className="panel pm-media-detail" aria-label="Selected product photos">
            {detailLoading && <Skeleton style={{ height: 220 }} />}
            {!detailLoading && selectedDetail && (
              <>
                <div className="pm-media-head">
                  <div>
                    <h2>{selectedDetail.name}</h2>
                    <small>
                      Model {selectedDetail.model} ·{" "}
                      {selectedDetail.hasUploadedImage
                        ? `${selectedDetail.images?.length ?? 1} uploaded photo(s)`
                        : "Using built-in catalogue fallback"}
                    </small>
                  </div>
                </div>

                <CatalogueImageUploader
                  label="Upload product photo"
                  busy={busyKey === `product-${selectedDetail.id}`}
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
                                disabled={busyKey !== null}
                                onClick={() => void handleSetPrimary(image)}
                              >
                                Make primary
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="outline"
                              disabled={busyKey !== null}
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
                    <p>
                      No uploaded photo yet. Shoppers see the built-in{" "}
                      <code>{selectedDetail.model}.webp</code> fallback until a photo is uploaded.
                    </p>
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
                    /{category.slug} · {hasUploaded ? "Uploaded" : "Built-in fallback"}
                  </small>
                  <CatalogueImageUploader
                    label={hasUploaded ? "Replace photo" : "Upload category photo"}
                    busy={busyKey === `category-${category.id}`}
                    progress={progress}
                    onUpload={(file) => handleCategoryUpload(category, file)}
                  />
                  {hasUploaded && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busyKey !== null}
                      onClick={() => void handleCategoryDelete(category)}
                    >
                      Revert to built-in photo
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </DashboardShell>
  );
}
