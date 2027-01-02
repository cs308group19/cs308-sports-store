import { Children, createElement, isValidElement, useState, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { type CataloguePanelProps, ProductManagement } from "./ProductManagement";

vi.mock("../../lib/supabase", () => ({ supabase: {} }));
// The server renderer skips layout effects, and the page sends no messages before it is mounted.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useLayoutEffect: (effect: () => void) => effect(),
}));

type GroupProps = { "aria-label": string; children: ReactNode };
type SectionButtonProps = { onClick: () => void; children: ReactNode };

describe("catalogue management and media integration", () => {
  it("opens product and category management with photo management available", () => {
    const html = renderToStaticMarkup(createElement(ProductManagement, { notify: () => {} }));

    expect(html).toContain("Add product");
    expect(html).toContain("Add category");
    expect(html).toMatch(/aria-pressed="false"[^>]*>Product &amp; category photos/);
    expect(html).not.toContain("Product photos (");
  });

  it("renders all three stock summaries without warnings before products load", () => {
    const html = renderToStaticMarkup(createElement(ProductManagement, { notify: () => {} }));
    const cards = html.match(/<article class="stat-card">.*?<\/article>/g);

    expect(cards).toEqual([
      '<article class="stat-card"><small>Active products</small><b>0</b><span class="">In the shop</span></article>',
      '<article class="stat-card"><small>Low stock</small><b>0</b><span class="">All stocked</span></article>',
      '<article class="stat-card"><small>Out of stock</small><b>0</b><span class="">None</span></article>',
    ]);
  });

  it("switches to both existing photo sections and removes management controls", () => {
    function SwitchToPhotos() {
      const [selected, setSelected] = useState(false);
      const page = ProductManagement({ notify: () => {} });
      if (!selected) {
        const group = Children.toArray(page.props.children).find(
          (child): child is ReactElement<GroupProps> =>
            isValidElement<GroupProps>(child) && child.props["aria-label"] === "Catalogue sections",
        );
        const photoButton = Children.toArray(group?.props.children).find(
          (child): child is ReactElement<SectionButtonProps> =>
            isValidElement<SectionButtonProps>(child) && child.props.children === "Product & category photos",
        );
        photoButton!.props.onClick();
        setSelected(true);
      }
      return page;
    }

    const html = renderToStaticMarkup(createElement(SwitchToPhotos));
    expect(html).toMatch(/aria-pressed="true"[^>]*>Product &amp; category photos/);
    expect(html).toContain("Product photos (0)");
    expect(html).toContain("Category photos (0)");
    expect(html).not.toContain("Add product");
    expect(html).not.toContain("Add category");
  });

  it("passes a failure on as a warning and a success as a normal message (SCRUM-52)", () => {
    const notify = vi.fn();
    function SendMessages() {
      const page = ProductManagement({ notify });
      const panel = Children.toArray(page.props.children).find(
        (child): child is ReactElement<CataloguePanelProps> =>
          isValidElement<CataloguePanelProps>(child) && typeof child.props.notify === "function",
      );
      panel!.props.notify("Only 2 in stock.", "warning");
      panel!.props.notify("Ball archived");
      return null;
    }

    renderToStaticMarkup(createElement(SendMessages));

    expect(notify.mock.calls).toEqual([["Only 2 in stock.", "warning"], ["Ball archived", undefined]]);
  });
});
