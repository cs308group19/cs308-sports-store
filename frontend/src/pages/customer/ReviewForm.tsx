import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/Button";
import { reviewErrorMessage, submitReview, type SubmittedReview } from "../../services/reviewApi";
import type { OrderHistoryLine } from "../../types/orderHistory";

export const RATING_HINT = "Pick 1 to 5 stars to save your review.";

/** SCRUM-132. Save stays disabled until a star is picked; this says why. */
export function showsRatingHint(rating: number, originalRating?: number): boolean {
  return !rating && !originalRating;
}

export function ReviewForm({
  line,
  onSaved,
  backToOrders,
}: {
  line: OrderHistoryLine;
  onSaved: (review: SubmittedReview) => void;
  backToOrders: () => void;
}) {
  const originalRating = line.review?.rating;
  const [rating, setRating] = useState(originalRating ?? 0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasComment = line.review?.hasComment ?? Boolean(line.review?.commentStatus);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return (
    <div className="page form-page">
      <form
        className="form-card"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!rating || busy || hasComment || (originalRating && !comment.trim())) return;
          setBusy(true);
          setError(null);
          try {
            const saved = await submitReview(line.id, rating, comment.trim() || undefined);
            if (!mounted.current) return;
            onSaved(saved);
            backToOrders();
          } catch (caught) {
            if (mounted.current) setError(reviewErrorMessage(caught));
          } finally {
            if (mounted.current) setBusy(false);
          }
        }}
      >
        <span className="eyebrow">Verified purchase</span>
        <h1>Rate your gear</h1>
        <p>{line.name}</p>
        <div className="rating-input" role="group" aria-label="Rating">
          {[1, 2, 3, 4, 5].map((stars) => (
            <button
              type="button"
              className={stars <= rating ? "active" : ""}
              aria-label={`${stars} ${stars === 1 ? "star" : "stars"}`}
              aria-pressed={stars === rating}
              disabled={busy || Boolean(originalRating)}
              onClick={() => setRating(stars)}
              key={stars}
            >
              ★
            </button>
          ))}
        </div>
        {showsRatingHint(rating, originalRating) && <small className="field-hint">{RATING_HINT}</small>}
        {!hasComment && (
          <label>
            {originalRating ? "Comment" : "Comment (optional)"}
            <textarea
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              disabled={busy}
              maxLength={2000}
              rows={5}
              placeholder="How did it perform?"
            />
          </label>
        )}
        <p>Ratings appear immediately. Written comments appear after approval.</p>
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={!rating || busy || hasComment || Boolean(originalRating && !comment.trim())}>
          {busy ? "Saving…" : originalRating ? "Submit comment" : "Save review"}
        </Button>
        <Button type="button" variant="ghost" onClick={backToOrders}>
          Back to orders
        </Button>
      </form>
    </div>
  );
}
