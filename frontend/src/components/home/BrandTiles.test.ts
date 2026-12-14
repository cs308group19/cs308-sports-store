import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { productStub } from "../../utils/productStub";
import { BrandTiles } from "./BrandTiles";

function render(name: string, loading = false) {
  const noop = () => undefined;
  return renderToStaticMarkup(createElement(BrandTiles, {
    products: [productStub({ id: 1, name, price: 12, image: "/shoe.webp" })],
    loading, openBrand: noop, openProduct: noop, openShop: noop,
  }));
}

it("keeps the Brands navigation target and a shop action for unbranded stock", () => {
  const html = render("Training shoes");
  expect(html).toContain('id="brands"');
  expect(html).toContain("Browse all products");
  expect(html).not.toContain('class="brand-tile"');
});

it("only shows the fallback once loading finishes and no brands match", () => {
  expect(render("Training shoes", true)).not.toContain("Browse all products");
  const html = render("Nike Running Shoes");
  expect(html).toContain('class="brand-tile"');
  expect(html).not.toContain("Browse all products");
});
