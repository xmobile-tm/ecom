import { describe, expect, it } from 'vitest';

import { hasHotDeals, hotDealsOf } from '@/pages/lib/hotDeals';

const sales = (...percents: number[]) =>
  percents.map((bestPercent, i) => ({ id: String(i), bestPercent }));

describe('hasHotDeals', () => {
  it('needs a sale strictly above 10 percent', () => {
    expect(hasHotDeals(sales(10))).toBe(false);
    expect(hasHotDeals(sales(11))).toBe(true);
    expect(hasHotDeals(sales(5, 10, 3))).toBe(false);
    expect(hasHotDeals([])).toBe(false);
  });
});

describe('hotDealsOf', () => {
  it('is empty when nothing triggers the section', () => {
    expect(hotDealsOf(sales(10, 8, 6))).toEqual([]);
  });

  it('lists sales strictly above 4 percent once triggered, in order', () => {
    expect(hotDealsOf(sales(4, 12, 5, 10, 3, 20))).toEqual(
      sales(4, 12, 5, 10, 3, 20).filter((s) => s.bestPercent > 4),
    );
    expect(hotDealsOf(sales(4, 12)).map((s) => s.bestPercent)).toEqual([12]);
  });
});
