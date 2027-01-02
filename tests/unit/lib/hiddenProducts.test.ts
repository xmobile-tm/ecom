import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getHiddenProductGroups,
  noImageInStockWhere,
  noPriceInStockWhere,
  outOfStockWhere,
} from '@/lib/hiddenProducts';

const db = vi.hoisted(() => ({ product: { findMany: vi.fn() } }));
vi.mock('@/lib/dbClient', () => ({ default: db }));

describe('hidden product rules', () => {
  it('scopes every group to active (not soft-deleted) products', () => {
    [noImageInStockWhere, noPriceInStockWhere, outOfStockWhere].forEach((w) =>
      expect(w).toMatchObject({ deletedAt: null }),
    );
  });

  it('excludes out-of-stock from no-photo / no-price and only lists sold-out in the last', () => {
    expect(noImageInStockWhere).toMatchObject({ outOfStockAt: null });
    expect(noPriceInStockWhere).toMatchObject({ outOfStockAt: null });
    expect(outOfStockWhere).toMatchObject({ outOfStockAt: { not: null } });
  });
});

describe('getHiddenProductGroups', () => {
  beforeEach(() => db.product.findMany.mockReset());

  it('returns noPrice, noImage, outOfStock in that order with full counts', async () => {
    db.product.findMany
      .mockResolvedValueOnce([
        { id: '1', slug: 's1', name: 'A', imgUrls: [], cachedPrice: null },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: '2', slug: 's2', name: 'B', imgUrls: [], cachedPrice: 5 },
        { id: '3', slug: 's3', name: 'C', imgUrls: [], cachedPrice: 0 },
      ]);
    const groups = await getHiddenProductGroups();
    expect(groups.map((g) => g.reason)).toEqual([
      'noPrice',
      'noImage',
      'outOfStock',
    ]);
    expect(groups.map((g) => g.count)).toEqual([1, 0, 2]);
    expect(groups[2].items[0]).toMatchObject({ price: 5, imageUrl: null });
    expect(groups[2].items[1].price).toBeNull();
  });
});
