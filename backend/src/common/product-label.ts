/** "Court shoe (size 42)", or only the name when no size was saved with the order line. */
export function productLabel(item: {
  productName: string;
  size?: string;
}): string {
  return item.size ? `${item.productName} (size ${item.size})` : item.productName;
}
