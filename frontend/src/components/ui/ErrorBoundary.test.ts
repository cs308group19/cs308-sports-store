import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ErrorBoundary, ErrorFallback } from "./ErrorBoundary";

describe("ErrorBoundary", () => {
  it("switches to its message when something below it fails to draw", () => {
    expect(ErrorBoundary.getDerivedStateFromError()).toEqual({ failed: true });
  });

  it("forgets the failure when another page is opened, and only then", () => {
    const failed = { failed: true, resetKey: "shop" };
    expect(
      ErrorBoundary.getDerivedStateFromProps({ children: null, resetKey: "shop" }, failed),
    ).toBeNull();
    expect(
      ErrorBoundary.getDerivedStateFromProps({ children: null, resetKey: "cart" }, failed),
    ).toEqual({
      failed: false,
      resetKey: "cart",
    });
  });

  it("draws its children while nothing has failed", () => {
    const html = renderToStaticMarkup(
      createElement(ErrorBoundary, null, createElement("p", null, "the page")),
    );
    expect(html).toBe("<p>the page</p>");
  });
});

describe("ErrorFallback", () => {
  it("tells a visitor what happened and what to do, without technical details", () => {
    const html = renderToStaticMarkup(
      createElement(ErrorFallback, { what: "page", retry: () => undefined }),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("Something went wrong on this page");
    expect(html).toContain("Try again");
    expect(html).toContain("Home page");
    expect(html).not.toMatch(/stack|undefined|TypeError/i);
  });

  it("has a smaller message for the chat", () => {
    const html = renderToStaticMarkup(
      createElement(ErrorFallback, { what: "chat", retry: () => undefined }),
    );
    expect(html).toContain("Rally ran into a problem.");
    expect(html).toContain("Try again");
  });
});
