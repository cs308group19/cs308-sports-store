import { describe, expect, it, vi } from "vitest";

// The order labels come from the order history's API module, which makes a Supabase client.
vi.mock("../lib/supabase", () => ({ supabase: {} }));

const { cartCount, deliveryLabel, orderContents, shortDate } = await import("./supportCustomer");

const line = (quantity: number) => ({
  productId: "1",
  name: "Racket",
  quantity,
  price: 10,
  lineTotal: 10 * quantity,
});

describe("the customer panel (SCRUM-50)", () => {
  it("writes dates in the viewer's time zone", () => {
    expect(shortDate("2026-11-01T22:30:00.000Z", "Europe/Istanbul")).toBe("2 Nov 2026");
    expect(shortDate("2026-11-01T22:30:00.000Z", "UTC")).toBe("1 Nov 2026");
    expect(shortDate("not a date")).toBe("");
  });

  it("lists what an order holds", () => {
    expect(
      orderContents([
        { name: "Pro Racket", quantity: 2 },
        { name: "Match Balls", quantity: 1 },
      ]),
    ).toBe("2 × Pro Racket, 1 × Match Balls");
    expect(orderContents([])).toBe("");
    expect(
      orderContents([
        { name: "Court shoe", size: "41", quantity: 1 },
        { name: "Court shoe", size: "42", quantity: 2 },
      ]),
    ).toBe("1 × Court shoe (size 41), 2 × Court shoe (size 42)");
  });

  it.each([
    ["processing", "Processing"],
    ["in_transit", "In transit"],
    ["delivered", "Delivered"],
    ["cancelled", "Cancelled"],
  ] as const)("names the delivery status %s", (status, label) => {
    expect(deliveryLabel(status)).toBe(label);
  });

  it("counts the pieces in the cart", () => {
    expect(cartCount([])).toBe("");
    expect(cartCount([line(1)])).toBe("1 item");
    expect(cartCount([line(2), line(3)])).toBe("5 items");
  });
});
