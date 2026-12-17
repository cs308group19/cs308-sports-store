import { cataloguePhoto } from "../../services/cataloguePhoto";
import type { SubmittedReview } from "../../services/reviewApi";
import type { Product } from "../../types/models";
import { Icon } from "./Icon";
import { ProductImage } from "./ProductImage";
import { Stars } from "./Stars";

export type ToastContent =
  | { message: string }
  | { added: Product }
  | { review: SubmittedReview; animate: boolean };

export function Toast({ toast, onViewCart }: { toast: ToastContent; onViewCart: () => void }) {
  return (
    <div className={`toast${"review" in toast ? " toast--review" : ""}`} role="status">
      {"added" in toast ? (
        <>
          <ProductImage
            src={toast.added.image}
            variants={toast.added.imageVariants}
            fallbackSrc={cataloguePhoto(toast.added.model)}
            sizes="40px"
            alt=""
            width="40"
            height="40"
          />
          <span>
            Added <b>{toast.added.name}</b> to your cart
          </span>
          <button onClick={onViewCart}>View cart →</button>
        </>
      ) : "review" in toast ? (
        <div className="review-toast-copy">
          <strong>Thanks for your review</strong>
          <span
            className={toast.animate ? "review-stars-pop" : undefined}
            key={`${toast.review.id}:${toast.review.commentStatus}`}
          >
            <Stars rating={toast.review.rating} />
          </span>
          {toast.review.commentStatus === "pending" && <small>Comment submitted for approval</small>}
        </div>
      ) : (
        <>
          <span className="toast-check">
            <Icon name="check" size={15} />
          </span>
          <span>{toast.message}</span>
        </>
      )}
    </div>
  );
}
