// @vitest-environment jsdom

import ProductGridContent from '@/pages/components/ProductGridContent';
import type { ProductFeedRequest } from '@/pages/lib/apis';
import {
  clearListSnapshots,
  listKey,
  setListSnapshot,
} from '@/pages/lib/listRestoration';
import { resetSaleAvailability } from '@/pages/lib/hooks/useSaleAvailability';
import PrevProductContextProvider from '@/pages/lib/PrevProductContext';
import ProductContextProvider from '@/pages/lib/ProductContext';
import { productIndexPageClasses } from '@/styles/classMaps/product';
import { Product } from '@prisma/client';
import { act, screen } from '@testing-library/react';
import mockRouter from 'next-router-mock';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const nothing = vi.hoisted(() => (): null => null);
const apis = vi.hoisted(() => ({
  fetchProducts: vi.fn(),
  fetchProductsCount: vi.fn(),
  fetchCategoryFacets: vi.fn(),
  fetchProductFilterOptions: vi.fn(),
  fetchColors: vi.fn(async (): Promise<never[]> => []),
}));
vi.mock('@/pages/lib/apis', () => apis);

const platform = vi.hoisted(() => ({ current: 'mobile' as 'mobile' | 'web' }));
vi.mock('@/pages/lib/PlatformContext', async () => ({
  ...(await vi.importActual<typeof import('@/pages/lib/PlatformContext')>(
    '@/pages/lib/PlatformContext',
  )),
  usePlatform: () => platform.current,
}));
const session = vi.hoisted(() => ({
  current: { user: null } as {
    user: { id: string; grade: string } | null;
    accessToken?: string;
    isLoading?: boolean;
  },
}));
vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => session.current,
}));
vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: () => ({
    categories: [] as never[],
    setSelectedCategoryId: vi.fn(),
  }),
}));
// The grid's infinite scroll: a handle on its loadMore.
const sentinel = vi.hoisted(() => ({
  loadMore: null as null | (() => Promise<void> | void),
  enabled: false,
}));
vi.mock('@/pages/lib/hooks/useLoadMoreSentinel', () => ({
  useLoadMoreSentinel: (args: { loadMore: () => void; enabled: boolean }) => {
    sentinel.loadMore = args.loadMore;
    sentinel.enabled = args.enabled;
  },
}));

// The feed itself is covered by EndlessFeed's tests; here only what the grid
// hands it matters.
const feed = vi.hoisted(() => ({
  props: null as null | {
    request: ProductFeedRequest | null;
    endOfResultsText?: string;
    gridClassName?: string;
  },
}));
vi.mock('@/pages/components/EndlessFeed', () => ({
  default: (props: {
    request: ProductFeedRequest | null;
    endOfResultsText?: string;
  }) => {
    feed.props = props;
    return createElement('div', { 'data-testid': 'endless-feed' });
  },
  FeedEndCard: () => createElement('div', { 'data-testid': 'feed-end-card' }),
}));

vi.mock('@/pages/components/Layout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/pages/components/ProductCard', () => ({
  default: ({ product }: { product?: { name: string } }) =>
    product ? createElement('div', null, product.name) : null,
}));
vi.mock('@/pages/components/AddEditProductDialog', () => ({
  default: nothing,
}));
vi.mock('@/pages/components/SimpleBreadcrumbs', () => ({ default: nothing }));
vi.mock('@/pages/components/FilterSidebar', () => ({ default: nothing }));
vi.mock('@/pages/components/FilterSheet', () => ({ default: nothing }));
vi.mock('@/pages/components/ActiveFilterChips', () => ({ default: nothing }));
vi.mock('@/pages/components/SortDropdown', () => ({ default: nothing }));
vi.mock('@/pages/components/Appbar', () => ({ SearchBar: nothing }));

const phone = (id: string, categoryId = 'phones') =>
  ({ id, name: `Phone ${id}`, categoryId }) as Product;

const grid = (props: Parameters<typeof ProductGridContent>[0]) =>
  renderWithProviders(
    createElement(
      ProductContextProvider,
      null,
      createElement(
        PrevProductContextProvider,
        null,
        createElement(ProductGridContent, props),
      ),
    ),
  );

/** Scrolls the grid to its end: the next page comes back empty. */
async function reachTheEnd() {
  apis.fetchProducts.mockResolvedValueOnce([]);
  await act(async () => {
    await sentinel.loadMore?.();
  });
}

// Phones and computers get the same list: it loads on as it is scrolled, and
// the feed follows where it ends.
describe.each(['mobile', 'web'] as const)(
  'ProductGridContent endless list and feed (%s)',
  (device) => {
    const scrollTo = vi.fn();

    beforeEach(() => {
      vi.clearAllMocks();
      clearListSnapshots();
      vi.stubGlobal('scrollTo', scrollTo);
      resetSaleAvailability();
      platform.current = device;
      session.current = { user: null, isLoading: false };
      feed.props = null;
      sentinel.loadMore = null;
      sentinel.enabled = false;
      apis.fetchProductsCount.mockResolvedValue(2);
      apis.fetchCategoryFacets.mockResolvedValue([]);
      apis.fetchProductFilterOptions.mockResolvedValue({
        total: 0,
        relaxations: {},
        colors: [],
        brandCounts: {},
        colorCounts: {},
        price: null,
      });
      apis.fetchProducts.mockResolvedValue([phone('a'), phone('b')]);
    });

    it('waits until the list has ended, then continues past the category', async () => {
      mockRouter.setCurrentUrl('/product-category/phones');
      grid({ landingCategoryId: 'phones' });

      expect(await screen.findByText('Phone a')).toBeInTheDocument();
      expect(screen.queryByTestId('endless-feed')).not.toBeInTheDocument();

      await reachTheEnd();

      expect(screen.getByTestId('endless-feed')).toBeInTheDocument();
      expect(feed.props?.endOfResultsText).toBe('That’s all that matched');
      expect(feed.props?.request).toEqual({
        anchorCategoryId: 'phones',
        continues: {
          categoryIds: ['phones'],
          searchKeyword: undefined,
          sale: undefined,
          recommended: undefined,
          brandIds: undefined,
          colors: undefined,
          minPrice: undefined,
          maxPrice: undefined,
        },
      });
    });

    it('hands the shopper’s filters over as part of the list the feed leaves out', async () => {
      mockRouter.setCurrentUrl(
        '/product-category/phones?brandIds=b1&brandIds=b2&minPrice=100&maxPrice=900&sale=1&sortBy=price_asc&colors=black',
      );
      grid({ landingCategoryId: 'phones' });
      await screen.findByText('Phone a');
      await reachTheEnd();

      // The feed ignores filters and sort: they only say what not to repeat.
      expect(feed.props?.request).toEqual({
        anchorCategoryId: 'phones',
        continues: {
          categoryIds: ['phones'],
          searchKeyword: undefined,
          sale: true,
          recommended: undefined,
          brandIds: ['b1', 'b2'],
          colors: ['black'],
          minPrice: '100',
          maxPrice: '900',
        },
      });
      expect(feed.props?.endOfResultsText).toBe(
        'No more products match your filters',
      );
    });

    it('the sale toggle alone counts as a filter', async () => {
      mockRouter.setCurrentUrl('/product-category/phones?sale=1');
      grid({ landingCategoryId: 'phones' });
      await screen.findByText('Phone a');
      await reachTheEnd();

      expect(feed.props?.request?.continues?.sale).toBe(true);
      expect(feed.props?.endOfResultsText).toBe(
        'No more products match your filters',
      );
    });

    it('a sort alone is not a filter', async () => {
      mockRouter.setCurrentUrl('/product-category/phones?sortBy=price_asc');
      grid({ landingCategoryId: 'phones' });
      await screen.findByText('Phone a');
      await reachTheEnd();

      expect(feed.props?.endOfResultsText).toBe('That’s all that matched');
      expect(feed.props?.request).not.toHaveProperty('sortBy');
    });

    it('on the sale page continues past the sale instead of filtering by it', async () => {
      mockRouter.setCurrentUrl('/sale');
      grid({ saleOnly: true });
      await screen.findByText('Phone a');
      await reachTheEnd();

      const request = feed.props?.request;
      expect(request?.continues?.sale).toBe(true);
      // The sale page itself is not a filter the shopper set.
      expect(feed.props?.endOfResultsText).toBe('That’s all that matched');
      expect(request?.continues?.categoryIds).toBeUndefined();
    });

    it('for a search, anchors on the top result’s category and continues past the term', async () => {
      apis.fetchProducts.mockResolvedValue([
        phone('a', 'laptops'),
        phone('b', 'phones'),
      ]);
      mockRouter.setCurrentUrl('/product?searchKeyword=macbook');
      grid({});
      await screen.findByText('Phone a');
      await reachTheEnd();

      expect(feed.props?.request).toEqual(
        expect.objectContaining({
          anchorCategoryId: 'laptops',
          continues: expect.objectContaining({
            searchKeyword: 'macbook',
            categoryIds: undefined,
          }),
        }),
      );
    });

    it('after an empty result shows the feed without the end-of-results line', async () => {
      apis.fetchProducts.mockResolvedValue([]);
      mockRouter.setCurrentUrl('/product-category/phones?brandIds=nothing');
      grid({ landingCategoryId: 'phones' });

      expect(await screen.findByTestId('endless-feed')).toBeInTheDocument();
      expect(feed.props?.endOfResultsText).toBeUndefined();
      expect(feed.props?.request?.anchorCategoryId).toBe('phones');
    });

    it('continues the recommended view all past the picks', async () => {
      mockRouter.setCurrentUrl('/product?recommended=1&sortBy=recommended');
      grid({});
      await screen.findByText('Phone a');
      await reachTheEnd();

      expect(feed.props?.request?.continues?.recommended).toBe(true);
      expect(feed.props?.request).not.toHaveProperty('sortBy');
    });

    it('a listing without category, search, filter or page scope just ends', async () => {
      mockRouter.setCurrentUrl('/product');
      grid({});
      await screen.findByText('Phone a');
      await reachTheEnd();

      expect(screen.queryByTestId('endless-feed')).not.toBeInTheDocument();
      expect(screen.getByTestId('feed-end-card')).toBeInTheDocument();
    });

    it('a filter without a category still gets the feed, of everything else', async () => {
      mockRouter.setCurrentUrl('/product?brandIds=b1');
      grid({});
      await screen.findByText('Phone a');
      await reachTheEnd();

      expect(screen.getByTestId('endless-feed')).toBeInTheDocument();
      expect(screen.queryByTestId('feed-end-card')).not.toBeInTheDocument();
      expect(feed.props?.endOfResultsText).toBe(
        'No more products match your filters',
      );
      expect(feed.props?.request).toEqual(
        expect.objectContaining({
          // No category: the top result's stands in.
          anchorCategoryId: 'phones',
          continues: expect.objectContaining({
            categoryIds: undefined,
            brandIds: ['b1'],
          }),
        }),
      );
    });

    it('a filter that matched nothing shows the feed without the end line', async () => {
      apis.fetchProducts.mockResolvedValue([]);
      mockRouter.setCurrentUrl('/product?brandIds=b1');
      grid({});

      expect(await screen.findByTestId('endless-feed')).toBeInTheDocument();
      expect(feed.props?.endOfResultsText).toBeUndefined();
      expect(feed.props?.request?.continues?.brandIds).toEqual(['b1']);
    });

    it('a listing without scope that found nothing shows neither', async () => {
      apis.fetchProducts.mockResolvedValue([]);
      mockRouter.setCurrentUrl('/product');
      grid({});
      expect(await screen.findByText('No Products Found!')).toBeInTheDocument();

      expect(screen.queryByTestId('endless-feed')).not.toBeInTheDocument();
      expect(screen.queryByTestId('feed-end-card')).not.toBeInTheDocument();
    });

    it.each(['imageless', 'priceless'])(
      'staff %s work lists end where they end',
      async (list) => {
        session.current = {
          user: { id: 'u1', grade: 'ADMIN' },
          accessToken: 'token',
          isLoading: false,
        };
        mockRouter.setCurrentUrl(`/product?${list}=1`);
        grid({});
        await screen.findByText('Phone a');
        await reachTheEnd();

        expect(screen.queryByTestId('endless-feed')).not.toBeInTheDocument();
        expect(screen.queryByTestId('feed-end-card')).not.toBeInTheDocument();
      },
    );

    it('adds the next page under the first instead of numbering pages', async () => {
      apis.fetchProductsCount.mockResolvedValue(149);
      mockRouter.setCurrentUrl('/product-category/phones');
      grid({ landingCategoryId: 'phones' });
      await screen.findByText('Phone a');

      apis.fetchProducts.mockResolvedValueOnce([phone('c'), phone('d')]);
      await act(async () => {
        await sentinel.loadMore?.();
      });

      expect(apis.fetchProducts).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, categoryIds: ['phones'] }),
      );
      ['a', 'b', 'c', 'd'].forEach((id) =>
        expect(screen.getByText(`Phone ${id}`)).toBeInTheDocument(),
      );
      expect(screen.getByText('149 Products')).toBeInTheDocument();
      ['Previous', 'Next', '1', '2'].forEach((name) =>
        expect(screen.queryByRole('button', { name })).not.toBeInTheDocument(),
      );
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('asks for the first page once, and for no more until it is there', async () => {
      let answer: (products: Product[]) => void = () => undefined;
      apis.fetchProducts.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      mockRouter.setCurrentUrl('/product-category/phones');
      grid({ landingCategoryId: 'phones' });
      await act(async () => {});
      expect(sentinel.enabled).toBe(false);

      await act(async () => answer([phone('a')]));

      expect(sentinel.enabled).toBe(true);
      expect(apis.fetchProducts).toHaveBeenCalledTimes(1);
    });

    it('starts a filtered list again from page 1, at the top', async () => {
      mockRouter.setCurrentUrl('/product-category/phones');
      grid({ landingCategoryId: 'phones' });
      await screen.findByText('Phone a');
      apis.fetchProducts.mockResolvedValueOnce([phone('c')]);
      await act(async () => {
        await sentinel.loadMore?.();
      });
      expect(scrollTo).not.toHaveBeenCalled();

      apis.fetchProducts.mockResolvedValueOnce([phone('z')]);
      await act(async () => {
        await mockRouter.push('/product-category/phones?brandIds=b9');
      });

      expect(await screen.findByText('Phone z')).toBeInTheDocument();
      expect(screen.queryByText('Phone a')).not.toBeInTheDocument();
      expect(apis.fetchProducts).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 1, brandIds: ['b9'] }),
      );
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
    });

    it('comes back to every page it had loaded, where the reader left off', async () => {
      window.history.replaceState(null, '', '/product-category/phones');
      mockRouter.setCurrentUrl('/product-category/phones');
      setListSnapshot(listKey(), {
        products: [phone('a'), phone('b'), phone('c')],
        page: 3,
        hasMore: true,
        totalCount: 149,
        scrollY: 4321,
      });
      grid({ landingCategoryId: 'phones' });

      expect(await screen.findByText('Phone c')).toBeInTheDocument();
      await vi.waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 4321));
      expect(scrollTo).not.toHaveBeenCalledWith(0, 0);
      expect(apis.fetchProducts).not.toHaveBeenCalled();

      // Scrolling on asks for the page after the restored ones.
      await reachTheEnd();
      expect(apis.fetchProducts).toHaveBeenCalledTimes(1);
      expect(apis.fetchProducts).toHaveBeenCalledWith(
        expect.objectContaining({ page: 4 }),
      );
    });

    it('gives the feed the list’s own grid, so their cards line up', async () => {
      mockRouter.setCurrentUrl('/product-category/phones');
      grid({ landingCategoryId: 'phones' });
      await screen.findByText('Phone a');
      await reachTheEnd();

      expect(feed.props?.gridClassName).toBe(
        productIndexPageClasses.boxes.productsGrid[device],
      );
    });

    it('takes the feed away again when a filter restarts the list', async () => {
      mockRouter.setCurrentUrl('/product-category/phones');
      grid({ landingCategoryId: 'phones' });
      await screen.findByText('Phone a');
      await reachTheEnd();
      expect(screen.getByTestId('endless-feed')).toBeInTheDocument();

      apis.fetchProducts.mockReturnValue(new Promise(() => {}));
      await act(async () => {
        await mockRouter.push('/product-category/phones?brandIds=b9');
      });

      expect(screen.queryByTestId('endless-feed')).not.toBeInTheDocument();
    });
  },
);
