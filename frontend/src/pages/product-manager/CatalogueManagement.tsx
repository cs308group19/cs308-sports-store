import { type FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/Button";
import { Icon } from "../../components/ui/Icon";
import { Skeleton } from "../../components/ui/Skeleton";
import {
  archiveCategory,
  archiveProduct,
  catalogueErrorMessage,
  changeStock,
  createCategory,
  createProduct,
  fetchStaffCategories,
  fetchStaffProducts,
  type StaffCategory,
  type StaffProduct,
} from "../../services/catalogueAdminApi";
import { cataloguePhoto } from "../../services/cataloguePhoto";
import { updateProductStock } from "../../services/productApi";
import type { ProductSize } from "../../types/models";
import {
  MIN_PRODUCT_PRICE,
  productStatus,
  type ProductFormValues,
  readProductForm,
  readStockChange,
  replaceProduct,
  stockSummary,
  WARRANTY_OPTIONS,
} from "../../utils/catalogueAdmin";
import { money } from "../../utils/format";
import type { CataloguePanelProps } from "./ProductManagement";

type LoadState = { status: "loading" } | { status: "ready" } | { status: "error"; message: string };

const FORM_FIELDS: (keyof ProductFormValues)[] = [
  "sku",
  "name",
  "model",
  "serialNumber",
  "description",
  "categoryId",
  "stock",
  "price",
  "cost",
  "warrantyStatus",
  "warrantyTerm",
  "distributor",
  "imageUrl",
];

function formValues(form: HTMLFormElement): ProductFormValues {
  const data = new FormData(form);
  return Object.fromEntries(
    FORM_FIELDS.map((field) => [field, String(data.get(field) ?? "")]),
  ) as ProductFormValues;
}

const photoOf = (product: StaffProduct) =>
  product.imageUrl?.trim() || cataloguePhoto(product.model);

const MAX_STOCK = 2_147_483_647;

/**
 * SCRUM-36 and SCRUM-37. The product manager adds and archives products and categories and
 * changes stock. The server checks every change (only product managers, stock never below 0, no
 * archived category with products for sale); this page shows its answer.
 */
export function CatalogueManagement({ notify, userId, busy, runMutation }: CataloguePanelProps) {
  const [products, setProducts] = useState<StaffProduct[]>([]);
  const [categories, setCategories] = useState<StaffCategory[]>([]);
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [showAdd, setShowAdd] = useState(false);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState<string | null>(null);
  /** What the manager typed into each product's stock box, by product id. */
  const [stockInputs, setStockInputs] = useState<Record<string, string>>({});
  /** The product waiting for "Yes, archive". */
  const [confirming, setConfirming] = useState<string | null>(null);
  const mounted = useRef(false);
  const loadVersion = useRef(0);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      loadVersion.current += 1;
    };
  }, []);

  const load = useCallback(async (options: { quiet?: boolean } = {}) => {
    if (!mounted.current) return;
    const version = ++loadVersion.current;
    if (!options.quiet) setState({ status: "loading" });
    try {
      const [productRows, categoryRows] = await Promise.all([
        fetchStaffProducts(),
        fetchStaffCategories(),
      ]);
      if (version !== loadVersion.current) return;
      setProducts(productRows);
      setCategories(categoryRows);
      setState({ status: "ready" });
    } catch (error) {
      if (version === loadVersion.current) {
        setState({ status: "error", message: catalogueErrorMessage(error) });
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Runs one change and shows the server's answer. After a refusal it shows what is saved now. */
  function run(key: string, work: () => Promise<string>) {
    if (state.status !== "ready") return;
    void runMutation(async () => {
      setSaving(key);
      try {
        notify(await work());
      } catch (error) {
        notify(catalogueErrorMessage(error), "warning");
        await load({ quiet: true });
      } finally {
        if (mounted.current) setSaving(null);
      }
    });
  }

  function addProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const result = readProductForm(formValues(form));
    if (!result.ok) {
      setFormErrors(result.errors);
      return;
    }
    setFormErrors([]);
    void run("add-product", async () => {
      const saved = await createProduct(result.product);
      setProducts((current) => replaceProduct(current, saved));
      form.reset();
      setShowAdd(false);
      await load({ quiet: true });
      return `${saved.name} added`;
    });
  }

  function moveStock(product: StaffProduct, direction: 1 | -1) {
    const key = String(product.id);
    const amount = readStockChange(stockInputs[key] ?? "");
    if (amount === null || amount < 0) {
      notify("Enter how many items to add or remove: a whole number above 0.", "warning");
      return;
    }
    if (direction === -1 && amount > product.stock) {
      notify(`Only ${product.stock} in stock. Enter a smaller quantity.`, "warning");
      return;
    }
    void run(`stock-${key}`, async () => {
      const saved = await changeStock(product.id, direction * amount);
      setProducts((current) => replaceProduct(current, saved));
      setStockInputs((current) => ({ ...current, [key]: "" }));
      return `${saved.name}: ${saved.stock} in stock`;
    });
  }

  function saveSizeStock(product: StaffProduct, size: ProductSize, nextStock: number) {
    if (!Number.isInteger(nextStock) || nextStock < 0 || nextStock > MAX_STOCK) {
      notify("Enter a whole number from 0 upward.", "warning");
      return;
    }
    void run(`stock-${product.id}-${size.id}`, async () => {
      const updated = await updateProductStock(
        product.id,
        { stock: nextStock, expectedStock: size.stock, variantId: size.id },
        userId,
      );
      setProducts((current) =>
        replaceProduct(current, {
          ...product,
          stock: updated.stock,
          ...(updated.sizes?.length ? { sizes: updated.sizes } : {}),
        }),
      );
      return `${product.name} (${size.size}): ${nextStock} in stock`;
    });
  }

  function removeProduct(product: StaffProduct) {
    setConfirming(null);
    void run(`archive-${product.id}`, async () => {
      const saved = await archiveProduct(product.id);
      setProducts((current) => replaceProduct(current, saved));
      await load({ quiet: true });
      return `${saved.name} archived`;
    });
  }

  function addCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const description = String(data.get("description") ?? "").trim();
    if (name === "") {
      notify("Enter a category name.", "warning");
      return;
    }
    void run("add-category", async () => {
      const saved = await createCategory(name, description || undefined);
      setCategories((current) => [...current, saved]);
      form.reset();
      return `${saved.name} added`;
    });
  }

  function removeCategory(category: StaffCategory) {
    void run(`category-${category.id}`, async () => {
      const saved = await archiveCategory(category.id);
      setCategories((current) =>
        current.map((row) => (String(row.id) === String(saved.id) ? saved : row)),
      );
      return `${saved.name} archived`;
    });
  }

  if (state.status === "error") {
    return (
      <div className="empty" role="alert">
        <h2>The catalogue could not be loaded</h2>
        <p>{state.message}</p>
        <Button onClick={() => void load()}>Try again</Button>
      </div>
    );
  }

  const summary = stockSummary(products);
  const hasLowStock = summary.lowStock > 0;
  const hasOutOfStock = summary.outOfStock > 0;
  const activeCategories = categories.filter((category) => category.isActive);

  return (
    <>
      <div className="catalogue-actions">
        <Button onClick={() => setShowAdd(!showAdd)} disabled={busy || state.status !== "ready"}>
          {showAdd ? "Close product form" : <><Icon name="plus" size={18} /> Add product</>}
        </Button>
      </div>
      {showAdd && (
        <form className="inline-form product-form" onSubmit={addProduct} noValidate>
          <label>
            Product SKU
            <input name="sku" required placeholder="RLY-P-0009" />
          </label>
          <label>
            Product name
            <input name="name" required placeholder="Product name" />
          </label>
          <label>
            Model
            <input name="model" required placeholder="RLY-2025-09" />
          </label>
          <label>
            Serial number
            <input name="serialNumber" required placeholder="R-90872" />
          </label>
          <label className="wide-field">
            Description
            <textarea
              name="description"
              required
              placeholder="Materials, fit, and performance details"
            />
          </label>
          <label>
            Category
            <select name="categoryId" required defaultValue="">
              <option value="" disabled>
                Choose a category
              </option>
              {activeCategories.map((category) => (
                <option key={category.id} value={String(category.id)}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Quantity in stock
            <input name="stock" required type="number" min={0} step={1} placeholder="0" />
          </label>
          <label>
            Price
            <input
              name="price"
              required
              type="number"
              min={MIN_PRODUCT_PRICE}
              step={0.01}
              placeholder={String(MIN_PRODUCT_PRICE)}
            />
          </label>
          <label>
            Cost (optional)
            <input name="cost" type="number" min={0} step={0.01} placeholder="Leave empty if unknown" />
          </label>
          <label>
            Warranty status
            <select name="warrantyStatus" defaultValue="active">
              {WARRANTY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Warranty term
            <input name="warrantyTerm" placeholder="24 months" />
          </label>
          <label>
            Distributor
            <input name="distributor" required placeholder="Distributor name" />
          </label>
          <label className="wide-field">
            Photo URL (optional)
            <input name="imageUrl" placeholder="https://…" />
          </label>
          {formErrors.length > 0 && (
            <ul className="wide-field form-errors" role="alert">
              {formErrors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          )}
          <Button type="submit" disabled={busy}>
            {saving === "add-product" ? "Saving..." : "Save product"}
          </Button>
        </form>
      )}

      <div className="stats-row">
        <article className="stat-card">
          <small>Active products</small>
          <b>{summary.active}</b>
          <span className="">In the shop</span>
        </article>
        <article className="stat-card">
          <small>Low stock</small>
          <b>{summary.lowStock}</b>
          <span className={hasLowStock ? "warning" : ""}>
            {hasLowStock ? "Needs attention" : "All stocked"}
          </span>
        </article>
        <article className="stat-card">
          <small>Out of stock</small>
          <b>{summary.outOfStock}</b>
          <span className={hasOutOfStock ? "warning" : ""}>
            {hasOutOfStock ? "Restock now" : "None"}
          </span>
        </article>
      </div>

      <div className="table-wrap" aria-busy={state.status === "loading"}>
        {state.status === "loading" ? (
          <div className="table-skeleton">
            <span className="sr-only" role="status">
              Loading products
            </span>
            {[0, 1, 2, 3].map((row) => (
              <Skeleton key={row} style={{ height: 40 }} />
            ))}
          </div>
        ) : products.length === 0 ? (
          <div className="empty">
            <h2>No products yet</h2>
            <p>Add the first product with the button above.</p>
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th>Price</th>
                <th>Cost</th>
                <th>Stock</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => {
                const key = String(product.id);
                const status = productStatus(product);
                return (
                  <tr key={key}>
                    <td>
                      <div className="table-product">
                        <img src={photoOf(product)} alt="" width="44" height="44" loading="lazy" />
                        <div>
                          <b>{product.name}</b>
                          <small>
                            ID {product.id} · {product.sku} · {product.model}
                          </small>
                        </div>
                      </div>
                    </td>
                    <td>{product.categoryName}</td>
                    <td>{money(product.price)}</td>
                    <td>{product.cost === null ? "-" : money(product.cost)}</td>
                    <td>
                      {product.isActive && product.sizes?.length ? (
                        <div className="stock-control-sized">
                          <b>{product.stock}</b>
                          <details className="inventory-sizes">
                            <summary>Stock by size</summary>
                            {product.sizes.map((size) => (
                              <SizeStockEditor
                                key={size.id}
                                productName={product.name}
                                size={size}
                                disabled={busy}
                                onSave={(nextStock) => saveSizeStock(product, size, nextStock)}
                              />
                            ))}
                          </details>
                        </div>
                      ) : (
                        <span className="stock-control">
                          <b>{product.stock}</b>
                          {product.isActive && (
                            <>
                              <input
                                className="stock-input"
                                type="number"
                                min={1}
                                step={1}
                                placeholder="Qty"
                                disabled={busy}
                                aria-label={`How many of ${product.name}`}
                                value={stockInputs[key] ?? ""}
                                onChange={(event) =>
                                  setStockInputs((current) => ({
                                    ...current,
                                    [key]: event.target.value,
                                  }))
                                }
                              />
                              <Button
                                variant="outline"
                                disabled={busy}
                                aria-label={`Add stock to ${product.name}`}
                                onClick={() => moveStock(product, 1)}
                              >
                                +
                              </Button>
                              <Button
                                variant="outline"
                                disabled={busy || product.stock === 0}
                                aria-label={`Remove stock from ${product.name}`}
                                onClick={() => moveStock(product, -1)}
                              >
                                −
                              </Button>
                            </>
                          )}
                        </span>
                      )}
                    </td>
                    <td>
                      <span className={status.className}>{status.label}</span>
                    </td>
                    <td>
                      {!product.isActive ? null : confirming === key ? (
                        <span className="button-group">
                          <Button variant="dark" disabled={busy} onClick={() => removeProduct(product)}>
                            Yes, archive
                          </Button>
                          <Button variant="outline" onClick={() => setConfirming(null)}>
                            Cancel
                          </Button>
                        </span>
                      ) : (
                        <button
                          className="danger-link"
                          disabled={busy}
                          onClick={() => setConfirming(key)}
                        >
                          Archive
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <h2 className="catalogue-section-title">Categories</h2>
      <form className="inline-form" onSubmit={addCategory}>
        <label>
          Category name
          <input name="name" required maxLength={50} placeholder="Cycling" />
        </label>
        <label className="wide-field">
          Description (optional)
          <input name="description" maxLength={300} placeholder="What belongs in this category" />
        </label>
        <Button type="submit" disabled={busy || state.status !== "ready"}>
          {saving === "add-category" ? "Saving..." : "Add category"}
        </Button>
      </form>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Category</th>
              <th>Active products</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {categories.map((category) => (
              <CategoryRow
                key={category.id}
                category={category}
                busy={busy}
                onArchive={() => removeCategory(category)}
              />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** One category. Like a product, it asks "Yes, archive" or "Cancel" before it is archived. */
export function CategoryRow({
  category,
  busy,
  onArchive,
}: {
  category: StaffCategory;
  busy: boolean;
  onArchive: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const hasProducts = category.activeProductCount > 0;

  return (
    <tr>
      <td>
        <b>{category.name}</b>
        {category.description && <small> · {category.description}</small>}
      </td>
      <td>{category.activeProductCount}</td>
      <td>
        <span className={category.isActive ? "status green" : "status gray"}>
          {category.isActive ? "Active" : "Archived"}
        </span>
      </td>
      <td>
        {!category.isActive ? null : confirming ? (
          <span className="button-group">
            <Button
              variant="dark"
              disabled={busy || hasProducts}
              onClick={() => {
                setConfirming(false);
                onArchive();
              }}
            >
              Yes, archive
            </Button>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </span>
        ) : (
          <button
            className="danger-link"
            disabled={busy || hasProducts}
            title={hasProducts ? "Archive its products first" : undefined}
            onClick={() => setConfirming(true)}
          >
            Archive
          </button>
        )}
      </td>
    </tr>
  );
}

function SizeStockEditor({
  productName,
  size,
  disabled,
  onSave,
}: {
  productName: string;
  size: ProductSize;
  disabled: boolean;
  onSave: (nextStock: number) => void;
}) {
  const [edit, setEdit] = useState<{ value: string; previousStock: number } | null>(null);
  const value = edit?.previousStock === size.stock ? edit.value : String(size.stock);
  const parsed = Number(value);
  const unchanged = value === "" || parsed === size.stock;

  return (
    <form
      className="inventory-stock"
      onSubmit={(event) => {
        event.preventDefault();
        if (unchanged) return;
        onSave(parsed);
        setEdit(null);
      }}
    >
      <label>
        <span>{size.size}</span>
        <input
          aria-label={`Stock for ${productName}, ${size.size}`}
          className="stock-input"
          required
          type="number"
          min={0}
          max={MAX_STOCK}
          step={1}
          value={value}
          disabled={disabled}
          onChange={(event) => setEdit({ value: event.target.value, previousStock: size.stock })}
        />
      </label>
      <Button type="submit" variant="outline" disabled={disabled || unchanged}>
        Save
      </Button>
    </form>
  );
}
