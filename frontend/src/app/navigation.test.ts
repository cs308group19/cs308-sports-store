import { describe, expect, it } from "vitest";
import { roleDefaults, roleNav, staffViews } from "./navigation";

/** SCRUM-131. The product manager lands on Deliveries, the first entry of their menu. */
describe("product manager navigation", () => {
  it("opens on Deliveries after sign-in", () => {
    expect(roleDefaults["Product Manager"]).toBe("pm-deliveries");
  });

  it("lists Deliveries first, then Review queue, Products and Invoices", () => {
    expect(roleNav["Product Manager"]).toEqual([
      ["Deliveries", "pm-deliveries"],
      ["Review queue", "pm-reviews"],
      ["Products", "pm-products"],
      ["Invoices", "pm-invoices"],
    ]);
  });

  it("opens on the first menu entry, and on a staff page", () => {
    expect(roleNav["Product Manager"][0][1]).toBe(roleDefaults["Product Manager"]);
    expect(staffViews.has(roleDefaults["Product Manager"])).toBe(true);
  });
});
