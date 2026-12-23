import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OrderHistoryLine } from "../../types/orderHistory";
import { RATING_HINT, ReviewForm, showsRatingHint } from "./ReviewForm";

const line: OrderHistoryLine = {
  id: 1,
  productId: 10,
  name: "Trail running shoe",
  model: null,
  imageUrl: null,
  quantity: 1,
  unitPricePaid: 100,
  lineTotal: 100,
  delivered: true,
  returnableQuantity: 0,
  returns: [],
  review: null,
};

const render = (l: OrderHistoryLine) =>
  renderToStaticMarkup(createElement(ReviewForm, { line: l, onSaved: () => {}, backToOrders: () => {} }));

describe("SCRUM-132 rating hint on the review form", () => {
  it("shows the hint while no star is picked", () => {
    expect(render(line)).toContain(RATING_HINT);
    expect(showsRatingHint(0)).toBe(true);
  });

  it("hides the hint once a star is picked", () => {
    for (const stars of [1, 2, 3, 4, 5]) expect(showsRatingHint(stars)).toBe(false);
  });

  it("does not show the hint when a review already exists", () => {
    const reviewed = { ...line, review: { rating: 4, hasComment: false, commentStatus: null } };
    expect(render(reviewed)).not.toContain(RATING_HINT);
    expect(showsRatingHint(4, 4)).toBe(false);
  });
});
