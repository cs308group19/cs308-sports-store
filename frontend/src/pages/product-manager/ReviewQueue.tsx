import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DashboardShell } from "../../components/layout/DashboardShell";
import { Button } from "../../components/ui/Button";
import { Stars } from "../../components/ui/Stars";
import { prefersReducedMotion, REDUCED_MOTION, useMediaQuery } from "../../hooks/useMediaQuery";
import { ApiError } from "../../lib/api";
import {
  fetchPendingReviews,
  moderateReview,
  type PendingReview,
  type ReviewDecision,
  reviewErrorMessage,
} from "../../services/reviewApi";
import type { Notify } from "../../components/ui/Toast";

type QueueState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; reviews: PendingReview[] };

export function ReviewQueue({ notify }: { notify: Notify }) {
  const [queue, setQueue] = useState<QueueState>({ status: "loading" });
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState<PendingReview["id"] | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [exiting, setExiting] = useState<ReadonlySet<PendingReview["id"]>>(new Set());
  const exitTimers = useRef(new Map<PendingReview["id"], number>());
  const resolving = useRef(false);
  const mounted = useRef(false);
  const reducedMotion = useMediaQuery(REDUCED_MOTION);

  function clearExitTimers(timers: Map<PendingReview["id"], number>) {
    timers.forEach((timer) => window.clearTimeout(timer));
    timers.clear();
  }

  useLayoutEffect(() => {
    const timers = exitTimers.current;
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearExitTimers(timers);
    };
  }, []);

  const removeReview = useCallback((id: PendingReview["id"]) => {
    const timer = exitTimers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      exitTimers.current.delete(id);
      setExiting(new Set(exitTimers.current.keys()));
    }
    setQueue((current) =>
      current.status === "ready"
        ? { ...current, reviews: current.reviews.filter((review) => review.id !== id) }
        : current,
    );
  }, []);

  useLayoutEffect(() => {
    if (reducedMotion) exitTimers.current.forEach((_timer, id) => removeReview(id));
  }, [reducedMotion, removeReview]);

  useEffect(() => {
    let active = true;
    fetchPendingReviews()
      .then((reviews) => {
        if (active) setQueue({ status: "ready", reviews });
      })
      .catch((error: unknown) => {
        if (active) setQueue({ status: "error", message: reviewErrorMessage(error) });
      });
    return () => {
      active = false;
    };
  }, [retry]);

  function refresh() {
    clearExitTimers(exitTimers.current);
    setExiting(new Set());
    setQueue({ status: "loading" });
    setRetry((attempt) => attempt + 1);
  }

  async function resolve(id: PendingReview["id"], decision: ReviewDecision) {
    if (resolving.current || exitTimers.current.has(id)) return;
    resolving.current = true;
    setActionError(null);
    setSaving(id);
    try {
      await moderateReview(id, decision);
      if (!mounted.current) return;
      if (prefersReducedMotion()) {
        removeReview(id);
      } else {
        // animationend can be skipped if the tab is hidden or CSS animation is disabled.
        exitTimers.current.set(id, window.setTimeout(() => removeReview(id), 280));
        setExiting(new Set(exitTimers.current.keys()));
      }
      notify(`Comment ${decision}`);
    } catch (error) {
      if (!mounted.current) return;
      setActionError(reviewErrorMessage(error));
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) refresh();
    } finally {
      resolving.current = false;
      if (mounted.current) setSaving(null);
    }
  }

  return (
    <DashboardShell eyebrow="Community quality" title="Review approval queue">
      {actionError && queue.status !== "error" && <p role="alert">{actionError}</p>}
      {queue.status === "loading" && <p role="status">Loading comments…</p>}
      {queue.status === "error" && (
        <div className="empty">
          <p role="alert">{queue.message}</p>
          <Button onClick={() => {
            setActionError(null);
            refresh();
          }}>Try again</Button>
        </div>
      )}
      {queue.status === "ready" && (
        queue.reviews.length === 0 ? (
          <div className="empty">No comments waiting for approval.</div>
        ) : (
          <div className="queue-grid">
            {queue.reviews.map((review) => (
              <article
                className={`review-queue${exiting.has(review.id) ? " review-queue--exiting" : ""}`}
                key={review.id}
                aria-busy={saving === review.id}
                onAnimationEnd={(event) => {
                  if (event.target === event.currentTarget && event.animationName === "review-queue-exit") {
                    removeReview(review.id);
                  }
                }}
              >
                <div className="review-user">
                  <span aria-hidden="true">{(review.author.trim()[0] ?? "?").toUpperCase()}</span>
                  <div>
                    <b>{review.author}</b>
                    <small>{review.productName}</small>
                  </div>
                </div>
                <Stars rating={review.rating} />
                <p>“{review.comment}”</p>
                <div>
                  <Button disabled={saving !== null || exiting.has(review.id)} onClick={() => void resolve(review.id, "approved")}>
                    Approve
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={saving !== null || exiting.has(review.id)}
                    onClick={() => void resolve(review.id, "rejected")}
                  >
                    Reject
                  </Button>
                </div>
              </article>
            ))}
          </div>
        )
      )}
    </DashboardShell>
  );
}
