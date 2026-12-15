import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

interface SalesAmounts {
  revenue: string;
  cost: string;
  profit: string;
}

interface DailySales extends SalesAmounts {
  date: string;
}

export interface SalesReport {
  from: string;
  to: string;
  totals: SalesAmounts;
  zeroCostLineCount: number;
  days: DailySales[];
}

@Injectable()
export class SalesAnalyticsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async report(from: string, to: string): Promise<SalesReport> {
    // Checkout books the order, lines and payment together. Later refunds stay in booked sales.
    // PostgreSQL uses its Istanbul time-zone rules to select full calendar days, independently of
    // the API server's time zone. Return monetary values as base 10 strings to preserve every cent.
    const rows = await this.prisma.$queryRaw<
      (DailySales & { zeroCostLineCount: bigint })[]
    >`
      WITH sales AS (
        SELECT (orders.created_at AT TIME ZONE 'Europe/Istanbul')::date AS sale_date,
               items.line_total AS revenue,
               items.unit_cost * items.quantity AS cost,
               items.unit_cost = 0 AS has_zero_cost
        FROM public.orders AS orders
        JOIN public.order_items AS items ON items.order_id = orders.id
        WHERE orders.status <> 'cancelled'
          AND orders.created_at >= (${from}::date::timestamp AT TIME ZONE 'Europe/Istanbul')
          AND orders.created_at < ((${to}::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul')
      )
      SELECT COALESCE(to_char(sale_date, 'YYYY-MM-DD'), '') AS date,
             COALESCE(SUM(revenue), 0.00)::text AS revenue,
             COALESCE(SUM(cost), 0.00)::text AS cost,
             COALESCE(SUM(revenue - cost), 0.00)::text AS profit,
             COUNT(*) FILTER (WHERE has_zero_cost) AS "zeroCostLineCount"
      FROM sales
      GROUP BY GROUPING SETS ((), (sale_date))
      ORDER BY sale_date NULLS FIRST`;

    // The empty grouping set supplies the totals row even when there are no qualifying sales.
    const [{ revenue, cost, profit, zeroCostLineCount }, ...days] = rows;
    return {
      from,
      to,
      totals: { revenue, cost, profit },
      zeroCostLineCount: Number(zeroCostLineCount),
      days: days.map(({ date, revenue, cost, profit }) => ({
        date,
        revenue,
        cost,
        profit,
      })),
    };
  }
}
