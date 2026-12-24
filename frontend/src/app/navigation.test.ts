import { describe, expect, it } from "vitest";
import { ownPath, pageOf, roleDefaults, roleNav, staffViews } from "./navigation";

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

/** SCRUM-45. My orders and My returns have their own addresses, like /notifications. */
describe("customer page addresses", () => {
  it.each([
    ["/orders", "orders"],
    ["/returns", "returns"],
    ["/notifications", "discount-notifications"],
    ["/", "home"],
    ["/auth", "login"],
  ] as const)("opens %s as %s", (pathname, view) => {
    expect(pageOf({ pathname, search: "" }).view).toBe(view);
  });

  it("gives each of these pages its address back, and none to other pages", () => {
    expect(ownPath("orders")).toBe("/orders");
    expect(ownPath("returns")).toBe("/returns");
    expect(ownPath("discount-notifications")).toBe("/notifications");
    expect(ownPath("shop")).toBeNull();
  });

  it("puts My returns in the account menu only, not in the top bar", () => {
    expect(roleNav.Customer.map(([, view]) => view)).not.toContain("returns");
  });
});
