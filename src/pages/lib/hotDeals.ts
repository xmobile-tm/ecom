import {
  HOT_DEALS_MIN_PERCENT,
  HOT_DEALS_TRIGGER_PERCENT,
} from '@/lib/saleConfig';

// Pure, so client code can import it without pulling in the database client.

// Hot deals shows only when some sale is bigger than the trigger percent.
export const hasHotDeals = (sales: { bestPercent: number }[]): boolean =>
  sales.some((sale) => sale.bestPercent > HOT_DEALS_TRIGGER_PERCENT);

// Once triggered, every sale bigger than the minimum percent, in the given
// order. Empty when nothing triggers it.
export const hotDealsOf = <T extends { bestPercent: number }>(
  sales: T[],
): T[] =>
  hasHotDeals(sales)
    ? sales.filter((sale) => sale.bestPercent > HOT_DEALS_MIN_PERCENT)
    : [];
