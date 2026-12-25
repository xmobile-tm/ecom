import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getHomeNewProductCategoryIds } from '@/lib/homeNewProducts';

const { mockFindMany } = vi.hoisted(() => ({ mockFindMany: vi.fn() }));

vi.mock('@/lib/dbClient', () => ({
  default: { category: { findMany: mockFindMany } },
}));

const root = (id: string, popular = false) => ({ id, popular });

describe('getHomeNewProductCategoryIds', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads the live top-level categories in their tree order', async () => {
    mockFindMany.mockResolvedValue([]);

    await getHomeNewProductCategoryIds();

    expect(mockFindMany).toHaveBeenCalledWith({
      where: { deletedAt: null, predecessorId: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, popular: true },
    });
  });

  it('keeps only the popular ones, in that order', async () => {
    mockFindMany.mockResolvedValue([
      root('phones', true),
      root('cases'),
      root('laptops', true),
    ]);

    await expect(getHomeNewProductCategoryIds()).resolves.toEqual([
      'phones',
      'laptops',
    ]);
  });

  it('falls back to the first top-level ones when none is popular', async () => {
    mockFindMany.mockResolvedValue(
      ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => root(id)),
    );

    await expect(getHomeNewProductCategoryIds()).resolves.toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
    ]);
  });

  it('stops at what the row has room for', async () => {
    mockFindMany.mockResolvedValue(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => root(id, true)),
    );

    await expect(getHomeNewProductCategoryIds()).resolves.toHaveLength(5);
  });
});
