import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Toast, type ToastContent } from "./Toast";

function renderToast(toast: ToastContent) {
  return renderToStaticMarkup(createElement(Toast, { toast, onViewCart: () => undefined }));
}

describe("successful review feedback", () => {
  it("shows the returned stars and keeps the pending comment status", () => {
    const html = renderToast({ review: { id: 12, rating: 3, commentStatus: "pending" }, animate: true });
    expect(html).toContain('role="status"');
    expect(html).toContain("Thanks for your review");
    expect(html).toContain("3 out of 5 stars");
    expect(html.match(/<span class="">★<\/span>/g)).toHaveLength(3);
    expect(html.match(/class="empty-star"/g)).toHaveLength(2);
    expect(html).toContain("Comment submitted for approval");
    expect(html).toContain("review-stars-pop");
  });

  it("shows rating-only success even when the motion is skipped", () => {
    const html = renderToast({ review: { id: 12, rating: 5, commentStatus: null }, animate: false });
    expect(html).toContain("Thanks for your review");
    expect(html).toContain("5 out of 5 stars");
    expect(html).not.toContain("Comment submitted for approval");
    expect(html).not.toContain("review-stars-pop");
  });
});
