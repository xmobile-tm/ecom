import type { GetStaticPathsContext } from 'next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchAllProductSlugs } from '@/pages/lib/apis';
import {
  PRERENDERED_PRODUCTS,
  STATIC_PATH_LOCALES,
} from '@/pages/lib/ssgLocales';
import { getStaticPaths } from '@/pages/product/[slug].page';

vi.mock('@/pages/lib/apis', () => ({
  fetchAllProductSlugs: vi.fn(),
}));

describe('product/[slug] getStaticPaths', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns only the first PRERENDERED_PRODUCTS slugs in order across all locales', async () => {
    const slugs = Array.from({ length: 60 }, (_, i) => `product-${i}`);
    vi.mocked(fetchAllProductSlugs).mockResolvedValueOnce(slugs);

    const locales = [...STATIC_PATH_LOCALES];
    const result = await getStaticPaths({
      locales,
    } as GetStaticPathsContext);

    expect(result.fallback).toBe('blocking');
    expect(result.paths).toEqual(
      slugs
        .slice(0, PRERENDERED_PRODUCTS)
        .flatMap((slug) =>
          locales.map((locale) => ({ params: { slug }, locale })),
        ),
    );
  });

  it('returns empty paths with blocking fallback when fetching slugs fails', async () => {
    vi.mocked(fetchAllProductSlugs).mockRejectedValueOnce(
      new Error('network error'),
    );
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await getStaticPaths({
      locales: [...STATIC_PATH_LOCALES],
    } as GetStaticPathsContext);

    expect(result).toEqual({
      paths: [],
      fallback: 'blocking',
    });
    expect(errorSpy).toHaveBeenCalledOnce();
  });
});
