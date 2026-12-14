import { describe, expect, it } from "vitest";
import { ratingCount, starRating } from "./starRating";

/** A product nobody has rated must not look like a zero-star product. */
describe("starRating", () => {
  it.each([0, -1, Number.NaN])("says there are no ratings yet for %s", (rating) => {
    expect(starRating(rating)).toEqual({
      filled: 0,
      text: "No ratings yet",
      label: "No ratings yet",
      rated: false,
    });
  });

  it("shows the average with one decimal and rounds the filled stars", () => {
    expect(starRating(4.4)).toEqual({
      filled: 4,
      text: "4.4",
      label: "4.4 out of 5 stars",
      rated: true,
    });
    expect(starRating(3.5).filled).toBe(4);
    expect(starRating(4.25).text).toBe("4.3");
  });

  it("shows a whole rating without decimals, as a single review does", () => {
    expect(starRating(5)).toMatchObject({ filled: 5, text: "5", label: "5 out of 5 stars" });
    expect(starRating(1)).toMatchObject({ filled: 1, text: "1" });
  });

  it("never fills more than five stars", () => {
    expect(starRating(7)).toMatchObject({ filled: 5, text: "5" });
  });
});

describe("ratingCount", () => {
  it("counts ratings in words", () => {
    expect(ratingCount(1)).toBe("1 rating");
    expect(ratingCount(12)).toBe("12 ratings");
  });

  it.each([0, -3, Number.NaN])("shows nothing for %s ratings", (count) => {
    expect(ratingCount(count)).toBeNull();
  });
});
