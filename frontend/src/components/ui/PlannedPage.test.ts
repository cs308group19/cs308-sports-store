import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProductManagement } from "../../pages/product-manager/ProductManagement";
import { Analytics } from "../../pages/sales-manager/Analytics";
import { Invoices } from "../../pages/sales-manager/Invoices";
import { Pricing } from "../../pages/sales-manager/Pricing";
import { Refunds } from "../../pages/sales-manager/Refunds";
import { PLANNED_LINE } from "./PlannedPage";

const notify = () => {};

/** Example values the pages used to show as if they were real. */
const OLD_FAKE = [
  "128",
  "$184.2k",
  "$184,240",
  "$48.7k",
  "$48,720",
  "$116.40",
  "2025-05",
  "INV-81",
  "Maya Chen",
  "Sam Reed",
  "Leo Martin",
  "RF-310",
  "RLY-80",
  "Range applied",
];

const pages: Array<[string, ReactElement, string[]]> = [
  ["Products", createElement(ProductManagement, { notify }), ["SCRUM-36", "SCRUM-37"]],
  ["Product invoices", createElement(Invoices, { notify, manager: "product" }), ["SCRUM-41"]],
  ["Invoices", createElement(Invoices, { notify }), ["SCRUM-41"]],
  ["Revenue overview", createElement(Analytics), ["SCRUM-42"]],
  ["Prices &amp; discounts", createElement(Pricing, { notify }), ["SCRUM-38", "SCRUM-40"]],
  ["Refund requests", createElement(Refunds, { notify }), ["SCRUM-46"]],
];

describe("SCRUM-133 planned manager pages", () => {
  it.each(pages)("%s says it is planned and shows no example data", (title, page, cards) => {
    const html = renderToStaticMarkup(page);
    expect(html).toContain(`<h1>${title}</h1>`);
    expect(html).toContain(PLANNED_LINE);
    for (const card of cards) expect(html).toContain(card);
    for (const fake of OLD_FAKE) expect(html).not.toContain(fake);
    expect(html).not.toContain("<table");
  });
});
