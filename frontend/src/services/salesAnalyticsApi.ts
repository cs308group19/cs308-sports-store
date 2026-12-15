import { apiFetch } from "../lib/api";

export interface SalesDateRange {
  from: string;
  to: string;
}

export interface SalesAmounts {
  revenue: string;
  cost: string;
  profit: string;
}

export interface DailySales extends SalesAmounts {
  date: string;
}

export interface SalesReport extends SalesDateRange {
  totals: SalesAmounts;
  zeroCostLineCount: number;
  days: DailySales[];
}

export function fetchSalesReport(range: SalesDateRange, userId: string): Promise<SalesReport> {
  const query = new URLSearchParams({ from: range.from, to: range.to });
  return apiFetch<SalesReport>(`/staff/sales-analytics?${query}`, { expectedUserId: userId });
}

/** The API sends exact decimal strings. Only the chart scale needs to convert them to numbers. */
export function formatSalesAmount(amount: string): string {
  const [whole, fraction] = amount.replace(/^-/, "").split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${amount.startsWith("-") ? "-" : ""}$${grouped}.${fraction}`;
}
