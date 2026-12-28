import { describe, expect, it } from "vitest";
import { checkoutValidationError } from "./checkoutValidation";

const now = new Date("2026-12-31T21:00:00Z");
const input = {
  deliveryRecipient: "Deniz Yılmaz",
  deliveryAddress: "Test address, Istanbul",
  cardholderName: "Deniz Yılmaz",
  cardNumber: "4242 4242 4242 4242",
  expiry: "01/27",
  cvv: "973",
};

describe("checkout form validation", () => {
  it("accepts a formatted demo card and a current expiry month", () => {
    expect(checkoutValidationError(input, now)).toBeNull();
    expect(checkoutValidationError({ ...input, cvv: "9731" }, now)).toBeNull();
  });

  it.each([
    { deliveryRecipient: "" },
    { deliveryAddress: "" },
    { cardholderName: "4242" },
    { cardNumber: "4242 4242 4242 4243" },
    { cardNumber: "0000 0000 0000 0000" },
    { expiry: "13/27" },
    { expiry: "12/26" },
    { cvv: "97310" },
  ])("shows an error for %o", (invalid) => {
    expect(checkoutValidationError({ ...input, ...invalid }, now)).toBeTruthy();
  });
});

/** SCRUM-124. The tax ID is checked only when checkout asks for it (no tax ID on file yet). */
describe("checkout tax ID", () => {
  it("does not ask for a tax ID when the form has no tax ID field", () => {
    expect(checkoutValidationError(input, now)).toBeNull();
  });

  it("accepts a valid tax ID on the first order", () => {
    expect(checkoutValidationError({ ...input, taxId: "TR-12345" }, now)).toBeNull();
  });

  it.each([
    ["", "Enter your tax ID."],
    ["1234", "A tax ID is 5 to 32 characters long."],
    ["TR_12345", "A tax ID may only contain letters, digits, spaces and hyphens."],
  ])("refuses the tax ID %j", (taxId, message) => {
    expect(checkoutValidationError({ ...input, taxId }, now)).toBe(message);
  });
});

describe("checkout home address", () => {
  it("is checked only when the form asks for it", () => {
    expect(checkoutValidationError({ ...input, homeAddress: "123 Fast Lane, Istanbul" }, now)).toBeNull();
    expect(checkoutValidationError({ ...input, homeAddress: "" }, now)).toBe("Enter your home address.");
    expect(checkoutValidationError({ ...input, homeAddress: "abc" }, now)).toBe("A home address is 5 to 500 characters long.");
  });
});
