import { describe, expect, it } from "vitest";
import { ownPath, pageOf, productIdOf, productPath, roleDefaults, roleNav, staffViews } from "./navigation";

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
    ["/shop", "shop"],
    ["/cart", "cart"],
    ["/checkout", "checkout"],
    ["/wishlist", "wishlist"],
    ["/profile", "profile"],
    ["/products/2", "product"],
    ["/", "home"],
    ["/auth", "login"],
    ["/no-such-page", "home"],
  ] as const)("opens %s as %s", (pathname, view) => {
    expect(pageOf({ pathname, search: "" }).view).toBe(view);
  });

  it("gives each of these pages its address back, and none to pages that share the home address", () => {
    expect(ownPath("orders")).toBe("/orders");
    expect(ownPath("returns")).toBe("/returns");
    expect(ownPath("discount-notifications")).toBe("/notifications");
    expect(ownPath("shop")).toBe("/shop");
    expect(ownPath("home")).toBeNull();
    expect(ownPath("invoice")).toBeNull();
    expect(ownPath("review")).toBeNull();
  });

  it("reads the product number from its address, and refuses anything else", () => {
    expect(productIdOf(productPath("27"))).toBe("27");
    for (const pathname of ["/products", "/products/", "/products/0", "/products/abc", "/products/2/x", "/products/-1"]) {
      expect(productIdOf(pathname)).toBeNull();
      expect(pageOf({ pathname, search: "" }).view).toBe("home");
    }
  });

  it("puts My returns in the account menu only, not in the top bar", () => {
    expect(roleNav.Customer.map(([, view]) => view)).not.toContain("returns");
  });
});

/** Every page in a staff menu can be reloaded and has an address no other page uses. */
describe("staff page addresses", () => {
  const staffMenus = [roleNav["Product Manager"], roleNav["Sales Manager"], roleNav["Support Agent"]].flat();

  it.each(staffMenus)("opens %s from its own address", (_label, view) => {
    const path = ownPath(view);

    expect(path).toMatch(/^\/staff\//);
    expect(pageOf({ pathname: path!, search: "" }).view).toBe(view);
  });

  it("covers every staff page", () => {
    expect(new Set(staffMenus.map(([, view]) => view))).toEqual(staffViews);
  });
});
