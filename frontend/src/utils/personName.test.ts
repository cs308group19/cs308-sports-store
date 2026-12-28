import { describe, expect, it } from "vitest";
import { isSameName, needsOwnAddress } from "./personName";

describe("the same person", () => {
  it.each([
    ["Ayşe Yılmaz", "Ayşe Yılmaz"],
    ["Ayşe Yılmaz", "  ayse   YILMAZ "],
    ["İpek Işık", "ipek isik"],
  ])("%s is %s", (one, other) => expect(isSameName(one, other)).toBe(true));

  it.each([
    ["Jamie Taylor", "Ayşe Yılmaz"],
    ["Jamie Taylor", "Jamie"],
  ])("%s is not %s", (one, other) => expect(isSameName(one, other)).toBe(false));
});

describe("asking for the customer's own address at checkout", () => {
  const customer = { name: "Jamie Taylor", homeAddress: null };

  it("asks when the parcel goes to someone else and the profile has no address", () => {
    expect(needsOwnAddress(customer, "Ayşe Yılmaz")).toBe(true);
    expect(needsOwnAddress({ ...customer, homeAddress: "  " }, "Ayşe Yılmaz")).toBe(true);
  });

  it("does not ask for the customer's own order, a saved address or an empty name", () => {
    expect(needsOwnAddress(customer, "jamie taylor")).toBe(false);
    expect(needsOwnAddress({ ...customer, homeAddress: "123 Fast Lane" }, "Ayşe Yılmaz")).toBe(false);
    expect(needsOwnAddress(customer, " ")).toBe(false);
  });
});
