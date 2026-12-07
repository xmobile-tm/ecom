import { describe, expect, it, vi } from 'vitest';

import { listingOrderBy } from '@/pages/api/product/listedProducts';
import { SORT_OPTIONS } from '@/pages/lib/constants';

// listedProducts imports the price route, which opens the database client.
vi.mock('@/lib/dbClient', () => ({ default: {} }));

const inStockFirst = { outOfStockAt: { sort: 'asc', nulls: 'first' } };
const byListingRank = { listingRank: { sort: 'asc', nulls: 'last' } };
const defaultOrder = [inStockFirst, byListingRank, { createdAt: 'desc' }];

describe('listingOrderBy', () => {
  it.each([
    [SORT_OPTIONS.PRICE_ASC, [inStockFirst, { cachedPrice: 'asc' }]],
    [SORT_OPTIONS.PRICE_DESC, [inStockFirst, { cachedPrice: 'desc' }]],
    [SORT_OPTIONS.A_Z, [inStockFirst, { name: 'asc' }]],
    [SORT_OPTIONS.NEWEST, [inStockFirst, { createdAt: 'desc' }]],
    [
      SORT_OPTIONS.RECOMMENDED,
      [
        inStockFirst,
        { recommendedOrder: { sort: 'asc', nulls: 'last' } },
        byListingRank,
        { createdAt: 'desc' },
      ],
    ],
  ])('%s', (sortBy, expected) => {
    expect(listingOrderBy(sortBy)).toEqual(expected);
  });

  it.each([
    [SORT_OPTIONS.DEFAULT],
    [SORT_OPTIONS.DISCOUNT],
    ['bogus'],
    [''],
    [undefined],
  ])('falls back to the default order for %j', (sortBy) => {
    expect(listingOrderBy(sortBy)).toEqual(defaultOrder);
  });

  it('always puts in-stock products first', () => {
    Object.values(SORT_OPTIONS).forEach((sortBy) => {
      expect(listingOrderBy(sortBy)[0]).toEqual(inStockFirst);
    });
  });
});
