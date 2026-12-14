import { describe, expect, it } from "vitest";
import { homeAddressProblem, profileEdit, taxIdProblem } from "./profileFields";

/** SCRUM-124. The same rules as the backend's ProfileDetailsDto. */
describe("taxIdProblem", () => {
  it.each(["TR-12345", "12345678901", "AB 12 34", "x".repeat(32), "  TR-12345  "])(
    "accepts %j",
    (taxId) => {
      expect(taxIdProblem(taxId)).toBeNull();
    },
  );

  it.each([
    ["", "Enter your tax ID."],
    ["   ", "Enter your tax ID."],
    ["1234", "A tax ID is 5 to 32 characters long."],
    ["x".repeat(33), "A tax ID is 5 to 32 characters long."],
    ["-12345", "A tax ID may only contain letters, digits, spaces and hyphens."],
    ["TR_12345", "A tax ID may only contain letters, digits, spaces and hyphens."],
    ["TR.12345", "A tax ID may only contain letters, digits, spaces and hyphens."],
  ])("refuses %j", (taxId, message) => {
    expect(taxIdProblem(taxId)).toBe(message);
  });
});

describe("homeAddressProblem", () => {
  it("accepts an address of 5 to 500 characters", () => {
    expect(homeAddressProblem("Moda, Kadıköy")).toBeNull();
    expect(homeAddressProblem("x".repeat(500))).toBeNull();
  });

  it.each([
    ["", "Enter your home address."],
    ["  ", "Enter your home address."],
    ["Moda", "A home address is 5 to 500 characters long."],
    ["x".repeat(501), "A home address is 5 to 500 characters long."],
  ])("refuses %j", (address, message) => {
    expect(homeAddressProblem(address)).toBe(message);
  });
});

describe("profileEdit", () => {
  const empty = { taxId: null, homeAddress: null };
  const filled = { taxId: "TR-12345", homeAddress: "Moda, Kadıköy" };

  it("sends both fields, trimmed, when an empty profile is filled in", () => {
    expect(profileEdit(empty, { taxId: " TR-12345 ", homeAddress: " Moda, Kadıköy " })).toEqual({
      ok: true,
      changes: { taxId: "TR-12345", homeAddress: "Moda, Kadıköy" },
    });
  });

  it("sends only the field that changed", () => {
    expect(profileEdit(filled, { taxId: "TR-12345", homeAddress: "Kadıköy, Istanbul" })).toEqual({
      ok: true,
      changes: { homeAddress: "Kadıköy, Istanbul" },
    });
  });

  it("sends nothing when nothing changed, even with extra spaces", () => {
    expect(profileEdit(filled, { taxId: " TR-12345", homeAddress: "Moda, Kadıköy  " })).toEqual({
      ok: true,
      changes: {},
    });
  });

  it("lets a field that was never set stay empty", () => {
    expect(profileEdit(empty, { taxId: "TR-12345", homeAddress: "" })).toEqual({
      ok: true,
      changes: { taxId: "TR-12345" },
    });
  });

  it("refuses to clear a saved tax ID", () => {
    expect(profileEdit(filled, { taxId: "", homeAddress: "Moda, Kadıköy" })).toEqual({
      ok: false,
      error: "Enter your tax ID.",
    });
  });

  it("refuses an invalid value instead of sending it", () => {
    expect(profileEdit(empty, { taxId: "TR_1", homeAddress: "Moda, Kadıköy" })).toMatchObject({
      ok: false,
    });
    expect(profileEdit(filled, { taxId: "TR-12345", homeAddress: "Moda" })).toEqual({
      ok: false,
      error: "A home address is 5 to 500 characters long.",
    });
  });
});
