export function isLowStock(stock: number): boolean {
  return stock >= 1 && stock <= 3;
}

export function stockLabel(stock: number): string {
  if (stock <= 0) return "Out of stock";
  if (isLowStock(stock)) return `Only ${stock} left`;
  return `${stock} in stock`;
}
