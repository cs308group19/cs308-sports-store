const plain = (name: string) =>
  name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ı/g, "i").replace(/\s+/g, " ").trim();

/**
 * True when both names are the same person's. Capital letters, extra spaces and Turkish letters
 * typed without their marks do not matter. The same rule as backend/src/checkout/person-name.ts.
 */
export function isSameName(one: string, other: string): boolean {
  return plain(one) === plain(other);
}

/**
 * Checkout asks for the customer's own address when the parcel goes to someone else and the
 * profile has no home address. The invoice is billed to the customer, not to that person.
 */
export function needsOwnAddress(
  customer: { name: string; homeAddress: string | null },
  recipient: string,
): boolean {
  return !customer.homeAddress?.trim() && recipient.trim() !== "" && !isSameName(recipient, customer.name);
}
