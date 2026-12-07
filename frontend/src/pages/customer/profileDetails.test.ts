import { describe, expect, it } from "vitest";
import type { SessionUser } from "../../auth/types";
import { initialsOf, NO_HOME_ADDRESS, NO_TAX_ID, profileDetails } from "./profileDetails";

const customer = (overrides: Partial<SessionUser> = {}): SessionUser => ({
  id: "c1",
  name: "Ayşe Yılmaz",
  email: "ayse@example.com",
  taxId: "TR-1234567890",
  homeAddress: "Orta Mah. 12, Tuzla, Istanbul",
  role: "Customer",
  ...overrides,
});

/** SCRUM-43/65. The profile page shows the signed-in customer's own data, never sample data. */
describe("profileDetails", () => {
  it("shows the name, email, tax ID and address of the signed-in customer", () => {
    expect(profileDetails(customer())).toEqual({
      initials: "AY",
      name: "Ayşe Yılmaz",
      email: "ayse@example.com",
      taxId: "TR-1234567890",
      address: "Orta Mah. 12, Tuzla, Istanbul",
    });
  });

  it("shows each account its own data", () => {
    const first = profileDetails(customer());
    const second = profileDetails(
      customer({
        id: "c2",
        name: "Mert Kaya",
        email: "mert@example.com",
        taxId: "TR-0987654321",
        homeAddress: "Moda, Kadıköy",
      }),
    );
    expect(second).toEqual({
      initials: "MK",
      name: "Mert Kaya",
      email: "mert@example.com",
      taxId: "TR-0987654321",
      address: "Moda, Kadıköy",
    });
    expect(second).not.toEqual(first);
  });

  it("never falls back to the old sample customer", () => {
    const details = profileDetails(customer({ taxId: null, homeAddress: null }));
    expect(JSON.stringify(details)).not.toMatch(/Jamie|Taylor|TR-308|Fast Lane/);
  });

  it.each([null, "", "   "])("says there is no address when it is %j", (homeAddress) => {
    expect(profileDetails(customer({ homeAddress })).address).toBe(NO_HOME_ADDRESS);
  });

  /** SCRUM-124. A new account has neither until its first order or a profile edit. */
  it.each([null, "", "   "])("says there is no tax ID when it is %j", (taxId) => {
    expect(profileDetails(customer({ taxId })).taxId).toBe(NO_TAX_ID);
  });

  it("shows both empty states for an account fresh from sign-up", () => {
    expect(profileDetails(customer({ taxId: null, homeAddress: null }))).toMatchObject({
      taxId: NO_TAX_ID,
      address: NO_HOME_ADDRESS,
    });
  });

  it("trims the saved values", () => {
    expect(profileDetails(customer({ taxId: "  TR-12345 ", homeAddress: " Moda " }))).toMatchObject({
      taxId: "TR-12345",
      address: "Moda",
    });
  });

  it("never shows a password", () => {
    expect(Object.keys(profileDetails(customer())).sort()).toEqual([
      "address",
      "email",
      "initials",
      "name",
      "taxId",
    ]);
  });
});

describe("initialsOf", () => {
  it.each([
    ["Jamie Taylor", "JT"],
    ["Ali Can Demir", "AD"],
    ["Cher", "C"],
    ["  ilker   ışık ", "İI"],
  ])("%j -> %s", (name, initials) => {
    expect(initialsOf(name, "x@example.com")).toBe(initials);
  });

  it("uses the email when the name is empty", () => {
    expect(initialsOf("  ", "mert@example.com")).toBe("M");
    expect(initialsOf("  ", "  mert@example.com")).toBe("M");
    expect(initialsOf("  ", "   ")).toBe("?");
  });
});
