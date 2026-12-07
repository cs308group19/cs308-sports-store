import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { CartViewItem } from "../../types/models";
import { Cart } from "./Cart";

vi.mock("../../hooks/useMediaQuery", () => ({
  REDUCED_MOTION: "",
  useMediaQuery: () => false,
}));

function render(prices: Partial<Pick<CartViewItem, "price" | "listPrice" | "discountRate">>) {
  const item: CartViewItem = {
    productId: "1",
    name: "Running shoe",
    imageUrl: null,
    stock: 4,
    quantity: 1,
    price: 20,
    lineTotal: prices.price ?? 20,
    ...prices,
  };
  const noop = () => undefined;
  return renderToStaticMarkup(
    createElement(Cart, {
      cart: { items: [item], total: item.lineTotal },
      mutating: false,
      changeQuantity: noop,
      removeItem: noop,
      navigate: noop,
      openProduct: noop,
    }),
  );
}

it.each([
  { price: 17.5, listPrice: 20, discountRate: 12.5 },
  { price: 0, listPrice: 20, discountRate: 100 },
])("shows the list price, $discountRate% off and the final unit price", (prices) => {
  const html = render(prices);
  expect(html).toContain("<s>");
  expect(html).toContain('Original unit price </span>$20.00</s>');
  expect(html).toContain(`${prices.discountRate}% off`);
  expect(html).toContain(`Unit price </span>$${prices.price.toFixed(2)}</b>`);
});

it.each([
  { listPrice: 20, discountRate: 0 },
  { listPrice: 20 },
  { discountRate: 12.5 },
  {},
])("shows only the unit price when a discount does not apply or is missing (%j)", (prices) => {
  const html = render(prices);
  expect(html).toContain('Unit price </span>$20.00</b>');
  expect(html).not.toContain('class="line-discount"');
});
