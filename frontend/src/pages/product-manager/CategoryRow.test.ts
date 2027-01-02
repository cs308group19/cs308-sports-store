import { Children, createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { StaffCategory } from "../../services/catalogueAdminApi";
import { CategoryRow } from "./CatalogueManagement";

vi.mock("../../lib/supabase", () => ({ supabase: {} }));

type ButtonProps = { children?: ReactNode; disabled?: boolean; onClick?: () => void };

const category = (overrides: Partial<StaffCategory> = {}): StaffCategory => ({
  id: 9,
  name: "Cycling",
  slug: "cycling",
  description: null,
  isActive: true,
  activeProductCount: 0,
  ...overrides,
});

function findButton(node: ReactNode, label: string): ButtonProps | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<ButtonProps>(child)) continue;
    if (child.props.onClick && child.props.children === label) return child.props;
    const inside = findButton(child.props.children, label);
    if (inside) return inside;
  }
  return undefined;
}

/** Draws the row, clicks the named buttons one after the other, and returns what is left on screen. */
function clickThrough(row: StaffCategory, clicks: string[], busy = false) {
  const onArchive = vi.fn();
  const left = [...clicks];
  function Row() {
    const drawn = CategoryRow({ category: row, busy, onArchive });
    const label = left.shift();
    if (label) {
      const button = findButton(drawn, label);
      if (!button || button.disabled) throw new Error(`"${label}" cannot be clicked`);
      button.onClick!();
    }
    return drawn;
  }
  const html = renderToStaticMarkup(
    createElement("table", null, createElement("tbody", null, createElement(Row))),
  );
  expect(left).toEqual([]);
  return { html, onArchive };
}

describe("archiving a category (SCRUM-52)", () => {
  it("asks first: a click on Archive archives nothing yet", () => {
    const { html, onArchive } = clickThrough(category(), ["Archive"]);

    expect(html).toContain("Yes, archive");
    expect(html).toContain("Cancel");
    expect(html).not.toContain("danger-link");
    expect(onArchive).not.toHaveBeenCalled();
  });

  it("archives once after Yes, archive and closes the question", () => {
    const { html, onArchive } = clickThrough(category(), ["Archive", "Yes, archive"]);

    expect(onArchive).toHaveBeenCalledOnce();
    expect(html).not.toContain("Yes, archive");
  });

  it("goes back to Archive after Cancel and archives nothing", () => {
    const { html, onArchive } = clickThrough(category(), ["Archive", "Cancel"]);

    expect(html).toMatch(/<button class="danger-link">Archive<\/button>/);
    expect(onArchive).not.toHaveBeenCalled();
  });

  it("cannot start while the category still has products, and says why", () => {
    const { html } = clickThrough(category({ activeProductCount: 2 }), []);

    expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="Archive its products first"[^>]*>Archive/);
  });

  it("cannot start while another change is being saved", () => {
    expect(clickThrough(category(), [], true).html).toMatch(/<button[^>]*disabled=""[^>]*>Archive/);
  });

  it("offers no Archive for a category that is already archived", () => {
    const { html } = clickThrough(category({ isActive: false }), []);

    expect(html).toContain("Archived");
    expect(html).not.toContain("<button");
  });
});
