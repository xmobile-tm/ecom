// @vitest-environment jsdom

import { useFetchWithCreds } from '@/pages/lib/fetch';
import Product from '@/pages/product/[slug].page';
import type { Product as PrismaProduct } from '@prisma/client';
import { screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductFeedRequest } from '@/pages/lib/apis';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('next/router', () => ({
  useRouter: () => ({ locale: 'en', back: vi.fn(), push: vi.fn() }),
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({ accessToken: '' }),
}));

vi.mock('@/pages/lib/NetworkContext', () => ({
  useNetworkContext: () => ({ network: 'fast' }),
}));

vi.mock('@/pages/lib/PrevProductContext', () => ({
  usePrevProductContext: () => ({}),
}));

vi.mock('@/pages/lib/ProductContext', () => ({
  useProductContext: () => ({ setProducts: vi.fn() }),
}));

// One object for every render: the page has an effect on `categories`, so a
// fresh array each time would re-render it forever.
vi.mock('@/pages/lib/CategoryContext', () => {
  const context = { categories: [] as never[] };
  return { useCategoryContext: () => context };
});

vi.mock('@/pages/lib/fetch', () => ({
  useFetchWithCreds: vi.fn(),
}));

vi.mock('@/pages/lib/apis', () => ({
  fetchColors: vi.fn(async () => []),
  fetchProducts: vi.fn(async () => []),
  fetchAllProductSlugs: vi.fn(),
}));

const platform = vi.hoisted(() => ({ current: 'mobile' as 'mobile' | 'web' }));
vi.mock('@/pages/lib/PlatformContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/PlatformContext')>()),
  usePlatform: () => platform.current,
}));

const feed = vi.hoisted(() => ({
  props: null as null | {
    request: ProductFeedRequest | null;
    hideWhenEmpty?: boolean;
    restoreScroll?: boolean;
  },
}));
vi.mock('@/pages/components/EndlessFeed', () => ({
  default: (props: { request: ProductFeedRequest | null }) => {
    feed.props = props;
    return createElement('div', { 'data-testid': 'endless-feed' });
  },
}));

vi.mock('@/pages/components/Layout', () => ({
  default: ({ children }: { children: ReactNode }) =>
    createElement('div', null, children),
}));

vi.mock('@/pages/components/SimpleBreadcrumbs', () => ({
  default: (): null => null,
}));

vi.mock('@/pages/components/FavoriteButton', () => ({
  default: (): null => null,
}));

vi.mock('@/pages/components/AddEditProductDialog', () => ({
  default: (): null => null,
}));

vi.mock('@/pages/components/AddToCart', () => ({
  default: ({ selectedVariant }: { selectedVariant?: string }) =>
    createElement('div', {
      'data-testid': 'add-to-cart',
      'data-variant': selectedVariant,
    }),
}));

const makeProduct = (id: string, categoryId: string) =>
  ({
    id,
    slug: id,
    name: 'Phone',
    description: null,
    price: '[p1]{1000}',
    imgUrls: [],
    tags: [],
    videoUrls: [],
    categoryId,
    outOfStockAt: null,
    sale: null,
  }) as unknown as PrismaProduct;

const render = (product: PrismaProduct) =>
  renderWithProviders(createElement(Product, { product } as never), {
    locale: 'en',
  });

describe('product page endless feed', () => {
  beforeEach(() => {
    feed.props = null;
    platform.current = 'mobile';
    vi.mocked(useFetchWithCreds).mockReturnValue((async () => ({
      success: true,
      data: { id: 'p1', priceInTmt: '1000', displayPriceTmt: '1000' },
    })) as never);
  });

  it('suggests from the product’s own category outward, without the product', async () => {
    render(makeProduct('prod-1', 'phones'));

    expect(await screen.findByTestId('endless-feed')).toBeInTheDocument();
    expect(feed.props?.request).toEqual({
      anchorCategoryId: 'phones',
      excludeIds: ['prod-1'],
    });
    expect(feed.props?.hideWhenEmpty).toBe(true);
    expect(feed.props?.restoreScroll).toBe(true);
  });

  it('follows the page to the next product', async () => {
    const { rerender } = render(makeProduct('prod-1', 'phones'));
    await screen.findByTestId('endless-feed');

    rerender(
      createElement(Product, {
        product: makeProduct('prod-2', 'laptops'),
      } as never),
    );
    expect(feed.props?.request).toEqual({
      anchorCategoryId: 'laptops',
      excludeIds: ['prod-2'],
    });
  });

  it('has the same feed on the web layout', async () => {
    platform.current = 'web';
    render(makeProduct('prod-1', 'phones'));

    expect(await screen.findByTestId('endless-feed')).toBeInTheDocument();
    expect(feed.props).toEqual({
      request: { anchorCategoryId: 'phones', excludeIds: ['prod-1'] },
      hideWhenEmpty: true,
      restoreScroll: true,
    });
  });
});
