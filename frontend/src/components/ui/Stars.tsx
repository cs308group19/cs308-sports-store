import { starRating } from "./starRating";

export function Stars({ rating }: { rating: number }) {
  const { filled, text, label, rated } = starRating(rating);
  return (
    <span className={`stars${rated ? "" : " stars-none"}`} role="img" aria-label={label}>
      {[1, 2, 3, 4, 5].map((star) => (
        <span className={star <= filled ? "" : "empty-star"} key={star}>
          ★
        </span>
      ))}{" "}
      <small>{text}</small>
    </span>
  );
}
