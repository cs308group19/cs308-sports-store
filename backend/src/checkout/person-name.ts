const plain = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * True when both names are the same person's. Capital letters, extra spaces and Turkish letters
 * typed without their marks do not matter. The checkout form uses the same rule.
 */
export function isSameName(one: string, other: string): boolean {
  return plain(one) === plain(other);
}
