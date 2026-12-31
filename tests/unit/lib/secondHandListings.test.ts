import { describe, expect, it } from 'vitest';

import { parseFilters } from '@/lib/secondHand/listings';

describe('parseFilters', () => {
  it('returns default sort and page for an empty query', () => {
    expect(parseFilters({})).toEqual({
      sort: 'newest',
      page: 1,
    });
  });

  it('parses all valid filter values and trims strings', () => {
    expect(
      parseFilters({
        device: ' PHONE ',
        brandId: ' brand-123 ',
        condition: 'LIKE_NEW',
        seller: 'PRIVATE',
        minPrice: '500',
        maxPrice: '15000',
        sort: 'cheap',
        page: '3',
      }),
    ).toEqual({
      device: 'PHONE',
      brandId: 'brand-123',
      condition: 'LIKE_NEW',
      seller: 'PRIVATE',
      minPrice: 500,
      maxPrice: 15000,
      sort: 'cheap',
      page: 3,
    });
  });

  it('supports every valid device, condition, seller, and sort option', () => {
    expect(parseFilters({ device: 'TABLET', sort: 'expensive' })).toEqual({
      device: 'TABLET',
      sort: 'expensive',
      page: 1,
    });
    expect(parseFilters({ device: 'WATCH', condition: 'FAIR' })).toEqual({
      device: 'WATCH',
      condition: 'FAIR',
      sort: 'newest',
      page: 1,
    });
    expect(parseFilters({ device: 'CONSOLE', seller: 'XMOBILE' })).toEqual({
      device: 'CONSOLE',
      seller: 'XMOBILE',
      sort: 'newest',
      page: 1,
    });
  });

  it('ignores junk, invalid, empty, negative, float, and overflow values', () => {
    expect(
      parseFilters({
        device: 'LAPTOP',
        brandId: '   ',
        condition: 'BROKEN',
        seller: 'UNKNOWN',
        minPrice: '-10',
        maxPrice: '12.5',
        sort: 'popular',
        page: '0',
      }),
    ).toEqual({
      sort: 'newest',
      page: 1,
    });

    expect(
      parseFilters({
        minPrice: '100abc',
        maxPrice: '999999999999999',
        page: '-2',
      }),
    ).toEqual({
      sort: 'newest',
      page: 1,
    });

    expect(
      parseFilters({
        minPrice: '',
        maxPrice: 'NaN',
        page: '2.5',
      }),
    ).toEqual({
      sort: 'newest',
      page: 1,
    });
  });

  it('caps huge page numbers at 1000', () => {
    expect(parseFilters({ page: '1000' }).page).toBe(1000);
    expect(parseFilters({ page: '5000' }).page).toBe(1000);
    expect(parseFilters({ page: '999999999999999' }).page).toBe(1000);
  });

  it('ignores array values for every parameter', () => {
    expect(
      parseFilters({
        device: ['PHONE', 'TABLET'],
        brandId: ['brand-1', 'brand-2'],
        condition: ['GOOD'],
        seller: ['PRIVATE'],
        minPrice: ['100'],
        maxPrice: ['5000'],
        sort: ['expensive'],
        page: ['4'],
      }),
    ).toEqual({
      sort: 'newest',
      page: 1,
    });
  });
});
