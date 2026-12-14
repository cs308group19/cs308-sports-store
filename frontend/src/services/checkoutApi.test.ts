import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", () => ({
  apiFetch: vi.fn(),
  ApiError: class ApiError extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));
const { ApiError, apiFetch } = await import("../lib/api");
const { isTaxIdRequired, placeOrder, TAX_ID_REQUIRED_MESSAGE } = await import("./checkoutApi");

const input = {
  deliveryRecipient: "Deniz Yılmaz",
  deliveryAddress: "Moda, Kadıköy",
  cardholderName: "Deniz Yılmaz",
  cardNumber: "4242424242424242",
  expiry: "12/30",
  cvv: "973",
};
const items = [{ productId: "2", quantity: 1, lineTotal: 12 }] as never;

/** The JSON the browser would send for the last placeOrder call. */
function sentBody(): Record<string, unknown> {
  const [, options] = vi.mocked(apiFetch).mock.calls.at(-1)!;
  return JSON.parse(JSON.stringify((options as { body: unknown }).body));
}

/** SCRUM-124. Checkout sends the tax ID only on the first order. */
describe("placeOrder tax ID", () => {
  it("sends the tax ID when the customer typed one", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({ orderId: "1", orderNumber: "RLY-1", invoiceId: "1" });

    await placeOrder({ ...input, taxId: "TR-12345" }, items, 20.96, "c1");

    expect(sentBody()).toMatchObject({ taxId: "TR-12345" });
  });

  it("leaves the tax ID out when the profile already has one", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({ orderId: "1", orderNumber: "RLY-1", invoiceId: "1" });

    await placeOrder(input, items, 20.96, "c1");

    expect(sentBody()).not.toHaveProperty("taxId");
  });
});

describe("isTaxIdRequired", () => {
  it("recognises the backend's missing tax ID answer", () => {
    expect(isTaxIdRequired(new ApiError(400, TAX_ID_REQUIRED_MESSAGE))).toBe(true);
  });

  it.each([
    ["another 400", new ApiError(400, "Enter a valid card number.")],
    ["a declined payment", new ApiError(402, "Payment was declined.")],
    ["a plain error", new Error(TAX_ID_REQUIRED_MESSAGE)],
  ])("ignores %s", (_case, error) => {
    expect(isTaxIdRequired(error)).toBe(false);
  });
});
