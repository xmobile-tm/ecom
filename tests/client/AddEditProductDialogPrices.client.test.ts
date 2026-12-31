// @vitest-environment jsdom

import AddEditProductDialog from '@/pages/components/AddEditProductDialog';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import type { AddEditProductProps } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

/**
 * The dialog's price pickers read the price list, which only staff may do, so
 * those requests must carry the admin's session. `lib/apis` is the real one.
 */
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({
  useFetchBlobWithCreds: vi.fn(),
  useFetchWithCreds: vi.fn(),
}));
vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: vi.fn(),
}));

const price = (id: string, name: string, shown: string) => ({
  id,
  name,
  price: '10',
  priceInTmt: shown,
  displayPriceTmt: shown,
  productId: null as string | null,
  product: null as null,
});

const fetchWithCreds = vi.fn();

const signIn = (accessToken: string | undefined) =>
  vi.mocked(useUserContext).mockReturnValue({ accessToken } as never);

const priceReads = () =>
  fetchWithCreds.mock.calls
    .map(([call]) => call)
    .filter(({ path }) => path.startsWith('/api/prices'));

const dialog = (args: Partial<AddEditProductProps>) =>
  createElement(AddEditProductDialog, {
    handleClose: vi.fn(),
    args: {
      open: true,
      dialogType: 'edit',
      imageUrls: [],
      name: '{"en":"Phone"}',
      tags: [],
      videoUrls: [],
      ...args,
    } as AddEditProductProps,
  });
const render = (args: Partial<AddEditProductProps>) =>
  renderWithProviders(dialog(args), { locale: 'en' });

describe('AddEditProductDialog prices', () => {
  beforeEach(() => {
    vi.mocked(useCategoryContext).mockReturnValue({
      categories: [
        { id: 'cat1', name: '{"en":"Phones"}', successorCategories: [] },
      ],
    } as never);
    // Brands and colours are public and still use plain fetch.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ json: async () => ({ success: true, data: [] }) })),
    );
    fetchWithCreds.mockReset().mockImplementation(async ({ path }) => ({
      success: true,
      data: path.includes('productId')
        ? [price('own', 'Own price', '100')]
        : [price('free', 'Category price', '200')],
    }));
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
    signIn('admin-token');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads its own and its category prices with the session', async () => {
    render({ id: 'p1', categoryId: 'cat1', price: '[own]' });

    await waitFor(() => expect(priceReads()).toHaveLength(2));
    expect(priceReads()).toEqual(
      expect.arrayContaining([
        {
          accessToken: 'admin-token',
          path: '/api/prices?productId=p1',
          method: 'GET',
        },
        {
          accessToken: 'admin-token',
          path: '/api/prices?categoryId=cat1',
          method: 'GET',
        },
      ]),
    );
    const basePrice = await screen.findByText(/Own price — 100/);
    fireEvent.mouseDown(basePrice);
    expect(await screen.findByText(/Category price — 200/)).toBeVisible();

    const plainFetches = vi.mocked(fetch).mock.calls.map(([url]) => `${url}`);
    expect(plainFetches.filter((url) => url.includes('/api/prices'))).toEqual(
      [],
    );
  });

  it('waits for the session, and does not reload when the token renews', async () => {
    signIn(undefined);
    const { rerender } = render({ id: 'p1', categoryId: 'cat1' });
    expect(priceReads()).toEqual([]);

    signIn('admin-token');
    rerender(dialog({ id: 'p1', categoryId: 'cat1' }));
    await waitFor(() => expect(priceReads()).toHaveLength(2));

    signIn('renewed-token');
    rerender(dialog({ id: 'p1', categoryId: 'cat1' }));
    expect(priceReads()).toHaveLength(2);
  });

  it('asks only for the category when adding a product', async () => {
    render({ dialogType: 'add', categoryId: 'cat1', name: undefined });
    await waitFor(() => expect(priceReads()).toHaveLength(1));
    expect(priceReads()[0].path).toBe('/api/prices?categoryId=cat1');
  });

  it('stays usable when the prices are refused', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    fetchWithCreds.mockResolvedValue({ message: 'Unauthorized' });
    render({ id: 'p1', categoryId: 'cat1' });
    await waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith(
        'Failed to fetch prices:',
        'Unauthorized',
      ),
    );
    expect(screen.getByRole('button', { name: 'Submit' })).toBeVisible();
    consoleError.mockRestore();
  });
});
