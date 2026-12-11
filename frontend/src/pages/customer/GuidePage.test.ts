import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { guides } from "../../content/guides";
import { GuidePage } from "./GuidePage";

vi.mock("../../hooks/useMediaQuery", () => ({
  REDUCED_MOTION: "",
  prefersReducedMotion: () => true,
  useMediaQuery: () => false,
}));

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

const noop = () => undefined;

describe("SCRUM-134 guide page", () => {
  it.each(guides)("$slug shows the whole guide", (guide) => {
    const html = renderToStaticMarkup(
      createElement(GuidePage, {
        guide,
        openGuide: noop,
        openCategory: noop,
        openProduct: noop,
        addToCart: noop,
        backToGuides: noop,
      }),
    );
    expect(html).toContain("← Back to guides");
    expect(html).toContain(`<h1>${escape(guide.title)}</h1>`);
    expect(html).toContain(`${guide.readTime} · Guide · RALLY`);
    expect(html).toContain(escape(guide.intro));
    for (const section of guide.sections) {
      expect(html).toContain(`<h2>${escape(section.heading)}</h2>`);
      expect(html).toContain(escape(section.body));
    }
    expect(html).toContain(`<b>Tip:</b> ${escape(guide.tip)}`);
    expect(html).toContain("Shop the guide");
    expect(html).toContain(`Shop all ${guide.category}`);
    for (const source of guide.sources) {
      expect(html).toContain(
        `<a href="${source.url}" target="_blank" rel="noopener noreferrer">${escape(`${source.publisher}: ${source.title}`)}</a>`,
      );
    }
    for (const other of guides.filter((item) => item !== guide)) expect(html).toContain(escape(other.title));
  });
});
