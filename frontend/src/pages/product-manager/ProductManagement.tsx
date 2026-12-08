import { useEffect, useState } from "react";
import { DashboardShell } from "../../components/layout/DashboardShell";
import { Button } from "../../components/ui/Button";
import { ApiError } from "../../lib/api";
import { fetchProducts, updateProductStock } from "../../services/productApi";
import type { Product } from "../../types/models";
import { money } from "../../utils/format";

const MAX_STOCK = 2_147_483_647;

export function ProductManagement({ notify, userId }: { notify: (s: string) => void; userId: string }) {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchProducts()
      .then((items) => {
        if (!cancelled) {
          setProducts(items);
          setLoadFailed(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => { cancelled = true; };
  }, [attempt]);

  const saveStock = async (product: Product, expectedStock: number, stock: number, variantId?: string) => {
    setSaving(true);
    try {
      const updated = await updateProductStock(product.id, { stock, expectedStock, variantId }, userId);
      setProducts((items) => items?.map((item) => item.id === updated.id ? updated : item) ?? null);
      notify("Stock updated");
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) setAttempt((value) => value + 1);
      throw error;
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardShell eyebrow="Catalog operations" title="Products">
      {loadFailed && (
        <p role="alert">
          Could not load inventory. <button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
        </p>
      )}
      {products === null ? (
        !loadFailed && <p role="status">Loading inventory…</p>
      ) : products.length === 0 ? (
        <p>There are no products in the catalogue.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th>Price</th>
                <th>Total stock</th>
                <th>Manage stock</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.id}>
                  <td>
                    <div className="table-product">
                      <img src={product.image} alt="" width="44" height="44" loading="lazy" />
                      <div><b>{product.name}</b><small>{product.model}</small></div>
                    </div>
                  </td>
                  <td>{product.category}</td>
                  <td>{money(product.price)}</td>
                  <td>{product.stock}</td>
                  <td>
                    {product.sizes?.length ? (
                      <details className="inventory-sizes">
                        <summary>Stock by size</summary>
                        {product.sizes.map((size) => (
                          <StockEditor
                            key={size.id}
                            label={size.size}
                            productName={product.name}
                            stock={size.stock}
                            disabled={saving}
                            save={(stock) => saveStock(product, size.stock, stock, size.id)}
                          />
                        ))}
                      </details>
                    ) : (
                      <StockEditor
                        label="One size"
                        productName={product.name}
                        stock={product.stock}
                        disabled={saving}
                        save={(stock) => saveStock(product, product.stock, stock)}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </DashboardShell>
  );
}

function StockEditor({
  label,
  productName,
  stock,
  disabled,
  save,
}: {
  label: string;
  productName: string;
  stock: number;
  disabled: boolean;
  save: (newStock: number) => Promise<void>;
}) {
  const [edit, setEdit] = useState<{ value: string; previousStock: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = edit?.previousStock === stock ? edit.value : String(stock);

  return (
    <form
      className="inventory-stock"
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        setError(null);
        try {
          await save(Number(value));
          setEdit(null);
        } catch (error) {
          setError(error instanceof ApiError ? error.message : "Could not update stock.");
        } finally {
          setSaving(false);
        }
      }}
    >
      <label>
        <span>{label}</span>
        <input
          aria-label={`Stock for ${productName}, ${label}`}
          className="stock-input"
          required
          type="number"
          min={0}
          max={MAX_STOCK}
          step={1}
          value={value}
          disabled={disabled}
          onChange={(event) => {
            setEdit({ value: event.target.value, previousStock: stock });
            setError(null);
          }}
        />
      </label>
      <Button type="submit" variant="outline" disabled={disabled || saving || value === "" || Number(value) === stock}>
        {saving ? "Saving…" : "Save"}
      </Button>
      {error && <small role="alert">{error}</small>}
    </form>
  );
}
