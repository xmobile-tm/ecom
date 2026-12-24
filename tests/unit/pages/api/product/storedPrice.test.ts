import { describe, expect, it } from 'vitest';

import { resolveBasePrice } from '@/pages/api/product/admin-list.page';
import { servedPrice, storedPrice } from '@/pages/lib/priceDisplay';

const row = {
  priceInTmt: '10',
  displayPriceTmt: '10',
  salePriceTmt: null as string | null,
};

describe('storedPrice', () => {
  it.each(['null{undefined}', 'null{undefined}{undefined}', 'null', '', null])(
    'reads %s as no price',
    (junk) => {
      expect(storedPrice(junk)).toBeNull();
      expect(resolveBasePrice(junk, new Map()).basePriceIssue).toBe('noPrice');
    },
  );

  it('keeps a reference or an amount and drops the served value', () => {
    expect(storedPrice('[p1]{10}')).toBe('[p1]');
    expect(storedPrice('100{undefined}')).toBe('100');
    expect(storedPrice('[p1]')).toBe('[p1]');
  });
});

describe('servedPrice', () => {
  it('appends the value to a reference only', () => {
    expect(servedPrice(null, null)).toBeNull();
    expect(servedPrice('100', null)).toBe('100');
    expect(servedPrice('[p1]', null)).toBe('[p1]{undefined}');
    expect(servedPrice('[p1]', row as never)).toBe('[p1]{10}');
  });
});
