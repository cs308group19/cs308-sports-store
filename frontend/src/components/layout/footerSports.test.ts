import { describe, expect, it } from "vitest";
import type { CategorySummary } from "../../services/productApi";
import { DEFAULT_SPORTS, footerSports, MAX_FOOTER_SPORTS } from "./footerSports";

const category = (slug: string, productCount = 3): CategorySummary => ({
  id: slug,
  name: slug[0].toUpperCase() + slug.slice(1),
  slug,
  productCount,
});

/** The footer links every sport the store sells, not a hand-written few. */
describe("footerSports", () => {
  it("lists every category from the store, in the store's order", () => {
    const categories = ["running", "basketball", "football", "gym", "sneakers", "accessories"].map(
      (slug) => category(slug),
    );

    expect(footerSports(categories).map((sport) => sport.slug)).toEqual([
      "running",
      "basketball",
      "football",
      "gym",
      "sneakers",
      "accessories",
    ]);
  });

  it("leaves out categories without products", () => {
    expect(footerSports([category("running"), category("tennis", 0)])).toEqual([
      { slug: "running", name: "Running" },
    ]);
  });

  it.each([
    ["before the categories load", null],
    ["when the store has no categories", []],
    ["when no category has products", [category("tennis", 0)]],
  ])("keeps the six demo sports %s", (_case, categories) => {
    expect(footerSports(categories)).toBe(DEFAULT_SPORTS);
    expect(DEFAULT_SPORTS).toHaveLength(6);
  });

  it("shows at most eight sports", () => {
    const many = Array.from({ length: 12 }, (_, index) => category(`sport${index}`));
    expect(footerSports(many)).toHaveLength(MAX_FOOTER_SPORTS);
  });
});
