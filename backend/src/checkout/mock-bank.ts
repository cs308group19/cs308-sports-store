function cardBrand(cardNumber: string): string {
  if (cardNumber.startsWith('4')) return 'Visa';
  if (/^3[47]/.test(cardNumber)) return 'Amex';
  const prefix = Number(cardNumber.slice(0, 4));
  if (/^5[1-5]/.test(cardNumber) || (prefix >= 2221 && prefix <= 2720)) {
    return 'Mastercard';
  }
  return 'Card';
}

export function mockPaymentCardDetails(cardNumber: string) {
  return { cardBrand: cardBrand(cardNumber), cardLast4: cardNumber.slice(-4) };
}
