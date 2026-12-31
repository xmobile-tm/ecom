// @vitest-environment jsdom

import Home from '@/pages/index.page';
import type { ProductFeedRequest } from '@/pages/lib/apis';
import {
  HOME_SALE_PRODUCTS_MOBILE,
  HOME_SALE_PRODUCTS_WEB,
} from '@/pages/lib/constants';
import { useBrandProducts } from '@/pages/lib/hooks/useBrandProducts';
import { useHomeSearch } from '@/pages/lib/hooks/useHomeSearch';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { screen } from '@testing-library/react';
import mockRouter from 'next-router-mock';
import { createElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/hooks/useHomeSearch', () => ({
  useHomeSearch: vi.fn(),
}));
vi.mock('@/pages/lib/hooks/useBrandProducts', () => ({
  useBrandProducts: vi.fn(),
}));
vi.mock('@/pages/lib/hooks/useImagelessProducts', () => ({
  useImagelessProducts: vi.fn(() => null),
}));
vi.mock('@/pages/lib/hooks/usePricelessProducts', () => ({
  usePricelessProducts: vi.fn(() => null),
}));
vi.mock('@/pages/lib/hooks/useSaleAvailability', () => ({
  reportSaleAvailability: vi.fn(),
}));
vi.mock('@/pages/lib/hooks/useSecondHandCount', () => ({
  reportSecondHandCount: vi.fn(),
}));
vi.mock('@/pages/lib/PlatformContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/PlatformContext')>()),
  usePlatform: vi.fn(),
}));
vi.mock('@/lib/promoBanners', () => ({ getStorefrontBanners: vi.fn() }));
vi.mock('@/lib/homeBrands', () => ({ getHomeBrands: vi.fn() }));
vi.mock('@/lib/secondHand/listings', () => ({ listVisible: vi.fn() }));
vi.mock('geoip-lite', () => ({ default: { lookup: vi.fn() } }));

vi.mock('@/pages/components/Layout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/pages/components/HomePromoTile', () => ({
  default: ({ product }: { product: { name: string } }) =>
    createElement('div', { 'data-testid': 'card' }, product.name),
}));
vi.mock('@/pages/components/PopularCategoriesSection', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/components/ProductCard', () => ({
  default: ({ product }: { product: { name: string } }) =>
    createElement('div', { 'data-testid': 'card' }, product.name),
}));
vi.mock('@/pages/components/PromoBannerSection', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/components/secondHand/SecondHandCard', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/components/SkeletonLoader', () => ({
  ProductGridSkeleton: (): null => null,
}));

const feed = vi.hoisted(() => ({
  props: null as null | {
    request: ProductFeedRequest | null;
    endOfResultsText?: string;
    restoreScroll?: boolean;
  },
}));
vi.mock('@/pages/components/EndlessFeed', () => ({
  default: (props: {
    request: ProductFeedRequest | null;
    endOfResultsText?: string;
  }) => {
    feed.props = props;
    return props.request
      ? createElement('div', { 'data-testid': 'endless-feed' })
      : null;
  },
}));

const products = (prefix: string, count: number, categoryId = 'cat') =>
  Array.from({ length: count }, (_, i) => ({
    id: `${prefix}-${i}`,
    name: `${prefix} ${i}`,
    categoryId,
  }));

type SearchState = Partial<ReturnType<typeof useHomeSearch>>;

function renderHome(
  platform: 'web' | 'mobile',
  {
    newest = products('New', 12),
    recommended = products('Pick', 3),
    onSale = [] as { id: string; name: string }[],
    brands = [] as { id: string; name: string }[],
    search = {} as SearchState,
  } = {},
) {
  vi.mocked(usePlatform).mockReturnValue(platform);
  vi.mocked(useHomeSearch).mockReturnValue({
    isSearching: false,
    results: [],
    isLoading: false,
    hasMore: false,
    failed: false,
    retry: vi.fn(),
    sentinelRef: { current: null },
    ...search,
  } as ReturnType<typeof useHomeSearch>);
  return renderWithProviders(
    createElement(Home, {
      locale: null,
      banners: [],
      initialProducts: newest,
      recommendedProducts: recommended,
      initialSearch: null,
      brands,
      initialBrand: null,
      saleProducts: onSale,
      hasMoreSale: false,
    } as never),
    { locale: 'en' },
  );
}

const brandHook = (over: Partial<ReturnType<typeof useBrandProducts>> = {}) =>
  vi.mocked(useBrandProducts).mockReturnValue({
    products: [],
    isLoading: false,
    failed: false,
    retry: vi.fn(),
    ...over,
  });

describe('home endless feed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    feed.props = null;
    mockRouter.setCurrentUrl('/');
    brandHook();
  });

  it('follows the sections on mobile, leaving out every card home shows', () => {
    const onSale = products('Sale', 15);
    renderHome('mobile', { onSale });

    expect(screen.getByTestId('endless-feed')).toBeInTheDocument();
    const request = feed.props?.request as ProductFeedRequest;
    expect(request.anchorCategoryId).toBeUndefined();
    expect(request).not.toHaveProperty('brandIds');
    expect(request.continues).toBeUndefined();
    const shownCards = screen
      .getAllByTestId('card')
      .map((card) => card.textContent);
    // Every card on the page is excluded, and nothing more: the sale cards
    // past the phone's cap aren't shown, so they may come up in the feed.
    expect(request.excludeIds).toEqual(
      expect.arrayContaining([
        ...products('Pick', 3).map(({ id }) => id),
        ...onSale.slice(0, HOME_SALE_PRODUCTS_MOBILE).map(({ id }) => id),
      ]),
    );
    expect(request.excludeIds).not.toContain(
      onSale[HOME_SALE_PRODUCTS_MOBILE].id,
    );
    expect(request.excludeIds).toHaveLength(shownCards.length);
    expect(new Set(request.excludeIds).size).toBe(request.excludeIds?.length);
    expect(feed.props?.endOfResultsText).toBeUndefined();
    expect(feed.props?.restoreScroll).toBe(true);
  });

  // The platform starts as 'mobile' (the server's guess) and turns 'web' on a
  // desktop after mount. Web lifts the two newest into promo tiles; the
  // phone's grid keeps them, so what the feed leaves out must follow a switch.
  it.each([
    ['mobile', 'web'],
    ['web', 'mobile'],
  ] as const)(
    'after a switch from %s to %s leaves out the new cards',
    (from, to) => {
      // The same props objects across the switch, as on a real page.
      const props = {
        locale: null,
        banners: [],
        initialProducts: products('New', 12),
        recommendedProducts: products('Pick', 3),
        initialSearch: null,
        brands: [],
        initialBrand: null,
        saleProducts: [],
        hasMoreSale: false,
      } as never;
      vi.mocked(useHomeSearch).mockReturnValue({
        isSearching: false,
        results: [],
        isLoading: false,
        hasMore: false,
        failed: false,
        retry: vi.fn(),
        sentinelRef: { current: null },
      } as ReturnType<typeof useHomeSearch>);
      vi.mocked(usePlatform).mockReturnValue(from);
      const { rerender } = renderWithProviders(createElement(Home, props), {
        locale: 'en',
      });
      vi.mocked(usePlatform).mockReturnValue(to);
      rerender(createElement(Home, props));

      const shownIds = screen
        .getAllByTestId('card')
        .map((card) => card.textContent?.replace(' ', '-'));
      expect([...(feed.props?.request?.excludeIds ?? [])].sort()).toEqual(
        [...shownIds].sort(),
      );
    },
  );

  it('never asks the API to exclude more than 100 ids', () => {
    renderHome('mobile', {
      recommended: products('Pick', 95),
      onSale: products('Sale', 10),
    });
    expect(feed.props?.request?.excludeIds?.length).toBe(100);
  });

  it('after a picked brand’s row moves on to every other product', () => {
    mockRouter.setCurrentUrl('/?brand=b1');
    brandHook({ products: products('Apple', 4) as never });
    renderHome('mobile', { brands: [{ id: 'b1', name: 'Apple' }] });

    // Not kept to the brand: only the row's own cards are left out.
    expect(feed.props?.request).toEqual({
      excludeIds: products('Apple', 4).map(({ id }) => id),
    });
  });

  it('a picked brand with nothing to show leaves out nothing', () => {
    mockRouter.setCurrentUrl('/?brand=b1');
    brandHook({ products: [] as never });
    renderHome('mobile', { brands: [{ id: 'b1', name: 'Apple' }] });

    expect(feed.props?.request).toEqual({ excludeIds: undefined });
  });

  it('waits for the picked brand’s products before starting', () => {
    mockRouter.setCurrentUrl('/?brand=b1');
    brandHook({ isLoading: true });
    renderHome('mobile', { brands: [{ id: 'b1', name: 'Apple' }] });
    expect(feed.props?.request).toBeNull();

    brandHook({ failed: true });
    renderHome('mobile', { brands: [{ id: 'b1', name: 'Apple' }] });
    expect(feed.props?.request).toBeNull();
  });

  it('holds back during a search that still has pages', () => {
    renderHome('mobile', {
      search: {
        isSearching: true,
        results: products('Hit', 20, 'phones') as never,
        hasMore: true,
      },
    });
    expect(feed.props?.request).toBeNull();
    expect(screen.queryByTestId('endless-feed')).not.toBeInTheDocument();
  });

  it.each([
    ['loading', { isLoading: true }],
    ['failed', { failed: true }],
  ])('holds back while the search is %s', (_, state) => {
    renderHome('mobile', {
      search: {
        isSearching: true,
        results: products('Hit', 3, 'phones') as never,
        ...state,
      },
    });
    expect(feed.props?.request).toBeNull();
  });

  it('continues an ended search past the term, from the top result’s category', () => {
    mockRouter.setCurrentUrl('/?searchKeyword=iphone');
    renderHome('mobile', {
      search: {
        isSearching: true,
        results: products('Hit', 3, 'phones') as never,
      },
    });
    expect(feed.props?.request).toEqual({
      anchorCategoryId: 'phones',
      continues: { searchKeyword: 'iphone' },
    });
    expect(feed.props?.endOfResultsText).toBe('That’s all that matched');
  });

  it('after a search that found nothing, suggests without the end-of-results line', () => {
    mockRouter.setCurrentUrl('/?searchKeyword=zzz');
    renderHome('mobile', { search: { isSearching: true, results: [] } });
    expect(feed.props?.request).toEqual({
      anchorCategoryId: undefined,
      continues: { searchKeyword: 'zzz' },
    });
    expect(feed.props?.endOfResultsText).toBeUndefined();
  });

  it('follows the sections on the web layout too, promo tiles included', () => {
    renderHome('web', { onSale: products('Sale', HOME_SALE_PRODUCTS_WEB) });

    expect(screen.getByTestId('endless-feed')).toBeInTheDocument();
    const shownIds = screen
      .getAllByTestId('card')
      .map((card) => card.textContent?.replace(' ', '-'));
    // The two promo tiles are the newest two.
    expect(shownIds).toEqual(expect.arrayContaining(['New-0', 'New-1']));
    expect([...(feed.props?.request?.excludeIds ?? [])].sort()).toEqual(
      [...shownIds].sort(),
    );
    expect(feed.props?.restoreScroll).toBe(true);
  });

  it('ignores a picked brand on the web layout, which has no brand row', () => {
    mockRouter.setCurrentUrl('/?brand=b1');
    brandHook({ isLoading: true });
    renderHome('web', { brands: [{ id: 'b1', name: 'Apple' }] });

    expect(feed.props?.request?.excludeIds).toEqual(
      expect.arrayContaining(products('Pick', 3).map(({ id }) => id)),
    );
  });

  it('continues an ended search on the web layout, and waits for its pages', () => {
    mockRouter.setCurrentUrl('/?searchKeyword=iphone');
    const search = {
      isSearching: true,
      results: products('Hit', 3, 'phones') as never,
    };
    const { unmount } = renderHome('web', {
      search: { ...search, hasMore: true },
    });
    expect(feed.props?.request).toBeNull();
    unmount();

    renderHome('web', { search });
    expect(feed.props?.request).toEqual({
      anchorCategoryId: 'phones',
      continues: { searchKeyword: 'iphone' },
    });
    expect(feed.props?.endOfResultsText).toBe('That’s all that matched');
  });
});
