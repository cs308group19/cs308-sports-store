import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Footer } from "../layout/Footer";
import { Header } from "../layout/Header";
import { roleNav } from "../../app/navigation";
import { GuidesSection } from "./GuidesSection";

vi.mock("../../hooks/useMediaQuery", () => ({
  REDUCED_MOTION: "",
  prefersReducedMotion: () => true,
  useMediaQuery: () => false,
}));

const noop = () => undefined;

describe("SCRUM-134 home page guides", () => {
  it("shows 3 guide cards of 2 minutes each", () => {
    const html = renderToStaticMarkup(createElement(GuidesSection, { openGuide: noop }));
    expect(html).toContain('id="guides"');
    expect(html.match(/class="journal-card"/g)).toHaveLength(3);
    expect(html.match(/2 min read · Guide/g)).toHaveLength(3);
    expect(html).not.toContain("Journal");
  });

  it('links "Guides" in the header and the footer, and no "Journal"', () => {
    const header = renderToStaticMarkup(
      createElement(Header, {
        role: "Customer",
        user: null,
        logout: noop,
        nav: roleNav.Customer,
        view: "home",
        navigate: noop,
        goToSection: noop,
        cartCount: 0,
        mobileOpen: false,
        setMobileOpen: noop,
      }),
    );
    const footer = renderToStaticMarkup(
      createElement(Footer, { navigate: noop, openCategory: noop, goToSection: noop, signedIn: false }),
    );
    expect(header).toContain("Guides");
    expect(footer).toContain("Guides");
    expect(header).not.toContain("Journal");
    expect(footer).not.toContain("Journal");
  });
});
