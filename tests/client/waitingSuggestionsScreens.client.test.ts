// @vitest-environment jsdom

/** Which waiting suggestions each admin edit screen asks to see, and when. */
import BrandOrderPage from '@/pages/admin/brands.page';
import CategoryHierarchyPage from '@/pages/admin/categories.page';
import PricesBulkTab from '@/pages/admin/prices/bulkUpload/PricesBulkTab';
import UpdatePrices from '@/pages/admin/prices/update.page';
import ProductsOverview from '@/pages/admin/products/edit.page';
import { fetchBrands, fetchProducts } from '@/pages/lib/apis';
import { fetchWithoutCreds, useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/components/admin/approvals/WaitingSuggestionsNote', () => ({
  default: ({
    itemType,
    ids,
    refreshKey,
  }: {
    itemType: string;
    ids?: string;
    refreshKey?: number;
  }) =>
    ids ? `[waiting ${itemType} ${ids} ${refreshKey ?? '-'}]` : (null as null),
  // The categories page asks itself and hands the cards to the view.
  WaitingSuggestionsView: (): null => null,
}));
vi.mock('next/router', () => ({
  useRouter: () => ({
    locale: 'en',
    query: {},
    pathname: '/',
    push: vi.fn(),
    beforePopState: vi.fn(),
    events: { on: vi.fn(), off: vi.fn() },
  }),
}));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({
  useFetchBlobWithCreds: vi.fn(),
  fetchWithoutCreds: vi.fn(),
  useFetchWithCreds: vi.fn(),
}));
vi.mock('@/pages/lib/CategoryContext', () => {
  const value = {
    categories: [] as never[],
    setCategories: vi.fn(),
    selectedCategoryId: 'c1',
    setSelectedCategoryId: vi.fn(),
  };
  return { useCategoryContext: () => value };
});
vi.mock('@/pages/lib/ProductContext', () => ({
  useProductContext: () => ({
    setProducts: vi.fn(),
    setSelectedProduct: vi.fn(),
  }),
}));
vi.mock('@/pages/lib/PrevProductContext', () => ({
  usePrevProductContext: () => ({
    setPrevCategory: vi.fn(),
    setPrevProducts: vi.fn(),
  }),
}));
vi.mock('@/pages/lib/apis', () => ({
  fetchBrands: vi.fn(),
  fetchProducts: vi.fn(),
  fetchColors: vi.fn(async (): Promise<never[]> => []),
  fetchPrices: vi.fn(async (): Promise<never[]> => []),
}));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  TOPBAR_HEIGHT: 64,
  default: ({ children }: { children: ReactNode }) => children,
}));

const product = {
  id: 'p1',
  name: '{"en":"Phone"}',
  categoryId: 'c1',
  brandId: 'b1',
  isOutOfStock: false,
  isRecommended: false,
  updatedAt: '2026-12-24T00:00:00.000Z',
  basePriceTmt: '10',
  basePriceIssue: null as null,
  staleTier: null as null,
};

const price = {
  id: 'r1',
  name: 'iPhone',
  price: '10',
  priceInTmt: '200',
  displayPriceTmt: '200',
  salePriceTmt: null as null,
  categoryId: 'c1',
  productId: null as null,
  dollarRateId: 1,
  outOfStockAt: null as null,
  updatedAt: '2026-01-01T00:00:00Z',
  priceCheckedAt: '2026-01-01T00:00:00Z',
};

const fetchWithCreds = vi.fn();

beforeEach(() => {
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'me', grade: 'ADMIN' },
    accessToken: 'token',
    isLoading: false,
  } as never);
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  fetchWithCreds.mockReset();
  fetchWithCreds.mockImplementation(
    async ({ path, method }: { path: string; method: string }) => {
      if (method !== 'GET') return { success: true, data: [] };
      if (path === '/api/prices/rate') return { success: true, data: [] };
      return {
        success: true,
        data: path === '/api/prices' ? [price] : [product],
      };
    },
  );
  vi.mocked(fetchWithoutCreds).mockResolvedValue({
    success: true,
    message: '',
    data: [
      {
        id: 'c1',
        name: '{"en":"Phones"}',
        predecessorId: null,
        popular: false,
        successorCategories: [],
      },
    ] as never,
  });
  vi.mocked(fetchBrands).mockResolvedValue([] as never);
  vi.mocked(fetchProducts).mockResolvedValue([
    {
      ...product,
      description: null,
      imgUrls: [],
      price: null,
      tags: [],
      videoUrls: [],
    },
  ] as never);
});

/** All notes on the page, the ones in dialogs too. */
const notes = () => document.body.textContent?.match(/\[waiting [^\]]+\]/g);

const shows = (...texts: string[]) =>
  waitFor(() =>
    expect(notes()).toEqual(texts.map((text) => `[waiting ${text}]`)),
  );

/** The brands are asked for by the screen itself, which draws their view. */
const asksBrands = () =>
  waitFor(() =>
    expect(
      fetchWithCreds.mock.calls.some(
        ([call]) => call.path === '/api/approvals/item?itemType=brand',
      ),
    ).toBe(true),
  );

describe('waiting suggestions on edit screens', { timeout: 30_000 }, () => {
  it('products: all of them, the form its own, again after a save', async () => {
    const user = userEvent.setup();
    renderWithProviders(createElement(ProductsOverview));
    await screen.findByText('Phone');
    await shows('product all 0');

    await user.click(screen.getByRole('checkbox', { name: 'Out of stock' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    // Nothing came back as saved, so nothing is asked again.
    await shows('product all 0');

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const form = await screen.findByRole('dialog');
    // The form asks for its own cards (for the note and the pictures) and for
    // those of the brands edited in it.
    await waitFor(() =>
      expect(
        fetchWithCreds.mock.calls.some(([{ path }]) =>
          path.endsWith('itemType=product&id=p1'),
        ),
      ).toBe(true),
    );
    await asksBrands();
    await user.click(within(form).getByRole('button', { name: 'Cancel' }));
    await shows('product all 1');
  });

  it('products: a new one has nothing waiting', async () => {
    const user = userEvent.setup();
    renderWithProviders(createElement(ProductsOverview));
    await user.click(screen.getByRole('button', { name: 'Add new product' }));
    await screen.findByRole('dialog');
    await shows('product all 0');
    await asksBrands();
  });

  it('products: a Helper also sees the brands they suggested', async () => {
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'me', grade: 'HELPER' },
      accessToken: 'token',
      isLoading: false,
    } as never);
    renderWithProviders(createElement(ProductsOverview));
    await shows('product all 0');
    await asksBrands();
  });

  it('categories: all, the edit form its own, again after a change', async () => {
    const user = userEvent.setup();
    renderWithProviders(createElement(CategoryHierarchyPage));
    await screen.findByText('Phones');
    const asked = () =>
      fetchWithCreds.mock.calls.filter(
        ([call]) => call.path === '/api/approvals/item?itemType=category',
      ).length;
    await waitFor(() => expect(asked()).toBe(1));

    await user.click(screen.getByRole('button', { name: 'Popular category' }));
    await waitFor(() => expect(asked()).toBe(2));

    await user.click(screen.getByRole('button', { name: 'Edit Category' }));
    const form = await screen.findByRole('dialog');
    // The form asks for its own cards, for the note and the picture.
    await waitFor(() =>
      expect(
        fetchWithCreds.mock.calls.some(([{ path }]) =>
          path.endsWith('itemType=category&id=c1'),
        ),
      ).toBe(true),
    );
    await user.click(within(form).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(asked()).toBe(3));
  });

  it('brands: all of them', async () => {
    renderWithProviders(createElement(BrandOrderPage));
    await shows('brand all -');
  });

  it('price sheet upload: all waiting prices', async () => {
    renderWithProviders(createElement(PricesBulkTab));
    await shows('price all -');
  });

  it('update prices: all of them', async () => {
    renderWithProviders(createElement(UpdatePrices));
    await screen.findByText('iPhone');
    await shows('price all 0');
  });
});
