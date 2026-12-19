import type { NewProduct, StaffProduct, WarrantyStatus } from "../services/catalogueAdminApi";

/** At or below this many items an active product counts as low on stock. */
export const LOW_STOCK = 5;
export const MIN_PRODUCT_PRICE = 0.01;

export const WARRANTY_OPTIONS: { value: WarrantyStatus; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "expired", label: "Expired" },
  { value: "not_applicable", label: "Not applicable" },
];

/** The fields of the "Add product" form, as the inputs hold them. */
export type ProductFormValues = Record<
  | "sku"
  | "name"
  | "model"
  | "serialNumber"
  | "description"
  | "categoryId"
  | "stock"
  | "price"
  | "cost"
  | "warrantyStatus"
  | "warrantyTerm"
  | "distributor"
  | "imageUrl",
  string
>;

export type ProductFormResult = { ok: true; product: NewProduct } | { ok: false; errors: string[] };

const REQUIRED_TEXT: [keyof ProductFormValues, string][] = [
  ["sku", "Product SKU"],
  ["name", "Product name"],
  ["model", "Model"],
  ["serialNumber", "Serial number"],
  ["description", "Description"],
  ["distributor", "Distributor"],
];

/** A money amount typed into the form: 0 or more, at most two decimals. */
export function parseMoney(raw: string): number | null {
  const text = raw.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  return Number(text);
}

/** A whole number typed into the form, optionally with a minus sign. */
export function parseWholeNumber(raw: string): number | null {
  const text = raw.trim();
  if (!/^-?\d+$/.test(text)) return null;
  return Number(text);
}

/**
 * Checks the "Add product" form the same way the server does, so most mistakes show up before
 * anything is sent. An empty cost, warranty term or photo URL means "not given".
 */
export function readProductForm(values: ProductFormValues): ProductFormResult {
  const errors: string[] = [];
  for (const [field, label] of REQUIRED_TEXT) {
    if (values[field].trim() === "") errors.push(`${label} is required.`);
  }
  if (values.categoryId === "") errors.push("Choose a category.");

  const stock = parseWholeNumber(values.stock);
  if (stock === null || stock < 0) errors.push("Stock must be a whole number, 0 or more.");

  const price = parseMoney(values.price);
  if (price === null || price < MIN_PRODUCT_PRICE) {
    errors.push(`Price must be at least ${MIN_PRODUCT_PRICE}, with at most two decimals.`);
  }

  const costText = values.cost.trim();
  const cost = costText === "" ? undefined : parseMoney(costText);
  if (cost === null) errors.push("Cost must be 0 or more, with at most two decimals.");

  if (!WARRANTY_OPTIONS.some((option) => option.value === values.warrantyStatus)) {
    errors.push("Choose a warranty status.");
  }

  const imageUrl = values.imageUrl.trim();
  if (imageUrl !== "" && !/^(https:\/\/|\/)/.test(imageUrl)) {
    errors.push("Image URL must start with https:// or /.");
  }

  if (errors.length > 0 || stock === null || price === null || cost === null) {
    return { ok: false, errors };
  }

  const warrantyTerm = values.warrantyTerm.trim();
  return {
    ok: true,
    product: {
      sku: values.sku.trim(),
      name: values.name.trim(),
      model: values.model.trim(),
      serialNumber: values.serialNumber.trim(),
      description: values.description.trim(),
      categoryId: values.categoryId,
      stock,
      price,
      ...(cost === undefined ? {} : { cost }),
      warrantyStatus: values.warrantyStatus as WarrantyStatus,
      ...(warrantyTerm === "" ? {} : { warrantyTerm }),
      distributor: values.distributor.trim(),
      ...(imageUrl === "" ? {} : { imageUrl }),
    },
  };
}

/** The three numbers above the product table. Archived products are not counted. */
export function stockSummary(products: readonly StaffProduct[]) {
  const active = products.filter((product) => product.isActive);
  return {
    active: active.length,
    lowStock: active.filter((product) => product.stock > 0 && product.stock <= LOW_STOCK).length,
    outOfStock: active.filter((product) => product.stock === 0).length,
  };
}

export function productStatus(product: StaffProduct): { label: string; className: string } {
  if (!product.isActive) return { label: "Archived", className: "status gray" };
  if (product.stock === 0) return { label: "Out of stock", className: "status red" };
  if (product.stock <= LOW_STOCK) return { label: "Low stock", className: "status amber" };
  return { label: "Active", className: "status green" };
}

/** Puts a saved product back into the list in place of its old version, or adds it on top. */
export function replaceProduct(products: readonly StaffProduct[], saved: StaffProduct): StaffProduct[] {
  const found = products.some((product) => String(product.id) === String(saved.id));
  return found
    ? products.map((product) => (String(product.id) === String(saved.id) ? saved : product))
    : [saved, ...products];
}

/** A stock change the manager typed: a whole number other than 0. */
export function readStockChange(raw: string): number | null {
  const change = parseWholeNumber(raw);
  return change === null || change === 0 ? null : change;
}
