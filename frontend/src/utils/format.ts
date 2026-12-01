export const money = (value: number) => `$${value.toFixed(2)}`;

/** For shop windows: "$110", but "$95.20" when there are cents. */
export const shortMoney = (value: number) => (Number.isInteger(value) ? `$${value}` : money(value));
