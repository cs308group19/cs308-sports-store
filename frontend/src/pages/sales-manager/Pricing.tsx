import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DashboardShell } from "../../components/layout/DashboardShell";
import { Button } from "../../components/ui/Button";
import { Skeleton } from "../../components/ui/Skeleton";
import { applyDiscount, fetchPricing, pricingErrorMessage, updatePricing } from "../../services/pricingApi";
import { money } from "../../utils/format";
import {
  MAX_DISCOUNT_RATE,
  matchesSearch,
  parseDiscountRate,
  type PricingChange,
  type PricingDraft,
  type PricingProduct,
  rowState,
  savedMessage,
} from "../../utils/pricing";
import type { Notify } from "../../components/ui/Toast";

type ListState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; products: PricingProduct[] };

export function PricingRow({
  product,
  draft,
  selected,
  busy,
  onSelect,
  onDraft,
  onSave,
}: {
  product: PricingProduct;
  draft?: PricingDraft;
  selected: boolean;
  busy: boolean;
  onSelect: (selected: boolean) => void;
  onDraft: (draft: PricingDraft) => void;
  onSave: (change: PricingChange) => void;
}) {
  const row = rowState(product, draft);
  const label = `${product.name} (${product.model})`;
  return (
    <tr className={product.isActive ? undefined : "pricing-inactive"}>
      <td>
        <input
          type="checkbox"
          aria-label={`Select ${label}`}
          checked={selected}
          disabled={busy}
          onChange={(event) => onSelect(event.target.checked)}
        />
      </td>
      <td>
        <div className="pricing-product">
          <b>{product.name}</b>
          <small>
            {product.model} · {product.category}
          </small>
          {!product.isActive && <span className="status red">Not in shop</span>}
        </div>
      </td>
      <td>{product.stock}</td>
      <td>
        <input
          className="pricing-input"
          inputMode="decimal"
          aria-label={`Price of ${label} in dollars`}
          aria-invalid={row.price === null}
          disabled={busy}
          value={row.priceText}
          onChange={(event) => onDraft({ ...draft, price: event.target.value })}
        />
      </td>
      <td>
        <input
          className="pricing-input"
          inputMode="decimal"
          aria-label={`Discount of ${label} in percent`}
          aria-invalid={row.discountRate === null}
          disabled={busy}
          value={row.rateText}
          onChange={(event) => onDraft({ ...draft, discountRate: event.target.value })}
        />
      </td>
      <td className="pricing-sale">
        {row.preview === null ? (
          <span className="pricing-invalid">Check the values</span>
        ) : (
          <>
            {row.discountRate !== null && row.discountRate > 0 && row.price !== null && (
              <s>
                <span className="sr-only">Was </span>
                {money(row.price)}
              </s>
            )}
            <b>{money(row.preview)}</b>
          </>
        )}
      </td>
      <td>
        <Button
          variant="outline"
          disabled={busy || !row.canSave}
          aria-label={`Save ${label}`}
          onClick={() => row.change && onSave(row.change)}
        >
          Save
        </Button>
      </td>
    </tr>
  );
}

export function Pricing({ notify, userId }: { notify: Notify; userId: string }) {
  const [list, setList] = useState<ListState>({ kind: "loading" });
  const [retry, setRetry] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, PricingDraft>>({});
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useState("");
  const [bulkRate, setBulkRate] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetchPricing(userId)
      .then((products) => {
        if (active) setList({ kind: "ready", products });
      })
      .catch((error: unknown) => {
        if (active) {
          setList({ kind: "error", message: pricingErrorMessage(error, "Could not load the price list. Please try again.") });
        }
      });
    return () => {
      active = false;
    };
  }, [userId, retry]);

  const products = list.kind === "ready" ? list.products : [];
  const shown = useMemo(() => products.filter((product) => matchesSearch(product, search)), [products, search]);
  // Only ticked rows the manager can see are changed, so a search never hides what a discount hits.
  const targets = shown.filter((product) => selected.has(product.id)).map((product) => product.id);
  const allShownSelected = shown.length > 0 && targets.length === shown.length;
  const bulkValue = parseDiscountRate(bulkRate);

  function merge(saved: PricingProduct[], clear: (draft: PricingDraft) => PricingDraft) {
    const byId = new Map(saved.map((product) => [product.id, product]));
    setList((current) =>
      current.kind === "ready"
        ? { ...current, products: current.products.map((product) => byId.get(product.id) ?? product) }
        : current,
    );
    setDrafts((current) => {
      const next = { ...current };
      for (const id of byId.keys()) {
        const kept = clear(next[id] ?? {});
        if (kept.price === undefined && kept.discountRate === undefined) delete next[id];
        else next[id] = kept;
      }
      return next;
    });
  }

  async function run(work: () => Promise<void>, fallback: string) {
    setBusy(true);
    setActionError(null);
    try {
      await work();
    } catch (error) {
      if (!mounted.current) return;
      const message = pricingErrorMessage(error, fallback);
      setActionError(message);
      notify(message, "warning");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function saveRow(product: PricingProduct, change: PricingChange) {
    void run(async () => {
      const saved = await updatePricing(product.id, change, userId);
      if (!mounted.current) return;
      merge([saved], () => ({}));
      notify(savedMessage(change, [saved]));
    }, `Could not save ${product.name}. Please try again.`);
  }

  function discountSelected(discountRate: number) {
    const ids = targets;
    if (ids.length === 0) return;
    void run(async () => {
      const saved = await applyDiscount(ids, discountRate, userId);
      if (!mounted.current) return;
      // A typed price stays; the typed discount gives way to the one just applied.
      merge(saved, ({ price }) => ({ price }));
      setSelected(new Set());
      setBulkRate("");
      notify(savedMessage({ discountRate }, saved));
    }, "Could not change the discount. Nothing was changed. Please try again.");
  }

  function toggle(id: string, on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <DashboardShell eyebrow="Merchandising" title="Prices & discounts">
      {list.kind === "loading" && (
        <div className="table-wrap table-skeleton" role="status" aria-busy="true">
          <span className="sr-only">Loading the price list</span>
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} style={{ height: 40 }} />
          ))}
        </div>
      )}
      {list.kind === "error" && (
        <div className="empty">
          <p role="alert">{list.message}</p>
          <Button
            onClick={() => {
              setList({ kind: "loading" });
              setRetry((attempt) => attempt + 1);
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {list.kind === "ready" && (
        <>
          <div className="pricing-toolbar">
            <label className="pricing-search">
              <span className="sr-only">Search by product name or model</span>
              <input
                type="search"
                placeholder="Search by name or model"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <small>
              Customers who saved a product in their wishlist are notified when a discount makes it cheaper.
            </small>
          </div>
          {targets.length > 0 && (
            <form
              className="pricing-bulk"
              aria-label="Discount for the selected products"
              onSubmit={(event) => {
                event.preventDefault();
                if (bulkValue !== null) discountSelected(bulkValue);
              }}
            >
              <label>
                Apply
                <input
                  className="pricing-input"
                  inputMode="decimal"
                  aria-label="Discount in percent"
                  aria-invalid={bulkRate !== "" && bulkValue === null}
                  placeholder={`0–${MAX_DISCOUNT_RATE}`}
                  disabled={busy}
                  value={bulkRate}
                  onChange={(event) => setBulkRate(event.target.value)}
                />
                % discount to {targets.length} selected
              </label>
              <Button type="submit" disabled={busy || bulkValue === null}>
                Apply
              </Button>
              <Button type="button" variant="outline" disabled={busy} onClick={() => discountSelected(0)}>
                Remove discount
              </Button>
            </form>
          )}
          {actionError && (
            <p className="pricing-error" role="alert">
              {actionError}
            </p>
          )}
          <div className="table-wrap pricing-table" aria-busy={busy}>
            {products.length === 0 ? (
              <p className="empty" role="status">
                There are no products yet.
              </p>
            ) : shown.length === 0 ? (
              <p className="empty" role="status">
                No product matches “{search.trim()}”.
              </p>
            ) : (
              <table>
                <caption className="sr-only">Product prices and discounts</caption>
                <thead>
                  <tr>
                    <th scope="col">
                      <input
                        type="checkbox"
                        aria-label="Select every product shown"
                        checked={allShownSelected}
                        disabled={busy}
                        onChange={(event) => {
                          const on = event.target.checked;
                          setSelected((current) => {
                            const next = new Set(current);
                            for (const product of shown) {
                              if (on) next.add(product.id);
                              else next.delete(product.id);
                            }
                            return next;
                          });
                        }}
                      />
                    </th>
                    <th scope="col">Product</th>
                    <th scope="col">Stock</th>
                    <th scope="col">Price ($)</th>
                    <th scope="col">Discount (%)</th>
                    <th scope="col">Sale price</th>
                    <th scope="col">
                      <span className="sr-only">Save</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((product) => (
                    <PricingRow
                      key={product.id}
                      product={product}
                      draft={drafts[product.id]}
                      selected={selected.has(product.id)}
                      busy={busy}
                      onSelect={(on) => toggle(product.id, on)}
                      onDraft={(draft) => setDrafts((current) => ({ ...current, [product.id]: draft }))}
                      onSave={(change) => saveRow(product, change)}
                    />
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </DashboardShell>
  );
}
