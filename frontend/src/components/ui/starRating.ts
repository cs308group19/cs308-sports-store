/**
 * What a star rating shows. A product nobody has rated yet has an average of 0; it shows
 * "No ratings yet" instead of five empty stars and a "0" that reads like a zero-star score.
 */
export interface StarRating {
  /** How many of the five stars are filled. */
  filled: number;
  /** The text after the stars: the average with one decimal, or "No ratings yet". */
  text: string;
  /** What a screen reader says. */
  label: string;
  rated: boolean;
}

export function starRating(rating: number): StarRating {
  if (!Number.isFinite(rating) || rating <= 0) {
    return { filled: 0, text: "No ratings yet", label: "No ratings yet", rated: false };
  }
  const value = Math.min(5, rating);
  const text = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return {
    filled: Math.round(value),
    text,
    label: `${text} out of 5 stars`,
    rated: true,
  };
}

/** "1 rating", "12 ratings", or nothing when there are none (the stars already say so). */
export function ratingCount(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  return `${count} rating${count === 1 ? "" : "s"}`;
}
