// @vitest-environment jsdom

/** A HELPER opens the product screens; every save is refused, nothing is lost. */
import ProductsOverview from '@/pages/admin/products/edit.page';
import { fetchBrands, fetchProducts } from '@/pages/lib/apis';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { subscribeHelperRefusal } from '@/pages/lib/helperRefusal';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('next/router', () => ({
  useRouter: () => ({ locale: 'en', query: {}, pathname: '/' }),
}));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('@/pages/lib/CategoryContext', () => {
  const categories = [{ id: 'c1', name: '{"en":"Phones"}' }];
  return { useCategoryContext: () => ({ categories }) };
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
  default: ({ children }: { children: ReactNode }) => children,
}));

const row = {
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

const fetchWithCreds = vi.fn();
const fetchMock = vi.fn();
const refused = vi.fn();
let unsubscribe: () => void;

beforeEach(() => {
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'me', grade: 'HELPER' },
    accessToken: 'token',
  } as never);
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  fetchWithCreds.mockReset();
  fetchWithCreds.mockImplementation(async ({ method }: { method: string }) =>
    method === 'GET'
      ? { success: true, data: [row] }
      : { success: false, message: 'helperChangeRefused' },
  );
  vi.mocked(fetchBrands).mockResolvedValue([
    { id: 'b1', name: 'Acme' },
  ] as never);
  vi.mocked(fetchProducts).mockResolvedValue([
    {
      id: 'p1',
      name: '{"en":"Phone"}',
      description: null,
      imgUrls: [],
      price: null,
      tags: [],
      videoUrls: [],
      brandId: 'b1',
      categoryId: 'c1',
    },
  ] as never);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => ({
    status: 403,
    json: async () => ({ success: false, code: 'HELPER_NEEDS_APPROVAL' }),
  }));
  vi.stubGlobal('fetch', fetchMock);
  refused.mockReset();
  unsubscribe = subscribeHelperRefusal(refused);
});

afterEach(() => {
  unsubscribe();
  vi.unstubAllGlobals();
});

const open = async () => {
  const user = userEvent.setup();
  renderWithProviders(createElement(ProductsOverview));
  await screen.findByText('Phone');
  return user;
};

describe('admin products as a Helper', { timeout: 20_000 }, () => {
  it('keeps a refused row edit staged and reports no success', async () => {
    const user = await open();
    const [outOfStock, recommended] = screen.getAllByRole('checkbox');
    expect((recommended as HTMLInputElement).disabled).toBe(true);

    await user.click(outOfStock);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(refused).toHaveBeenCalled());
    expect((outOfStock as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the edit form open with what was typed', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const form = within(await screen.findByRole('dialog'));
    expect(
      (form.getByRole('checkbox', { name: 'Recommended' }) as HTMLInputElement)
        .disabled,
    ).toBe(true);
    await form.findByText('Acme');
    expect(form.queryByRole('button', { name: 'Delete' })).toBeNull();

    const name = form.getByRole('textbox', { name: 'In English *' });
    await user.clear(name);
    await user.type(name, 'New phone');
    await user.click(form.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(refused).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][1].method).toBe('PUT');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect((name as HTMLInputElement).value).toBe('New phone');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps a refused new brand name in its field', async () => {
    const user = await open();
    await user.click(await screen.findByText('Acme'));
    await user.click(screen.getByRole('option', { name: /add brand/i }));
    const field = screen.getByPlaceholderText('Brand Name');
    await user.type(field, 'Zeta{Enter}');
    const posts = () =>
      fetchWithCreds.mock.calls.filter(([args]) => args.method === 'POST');

    await waitFor(() => expect(posts()).toHaveLength(1));
    await user.tab();
    expect((field as HTMLInputElement).value).toBe('Zeta');
    expect(posts()).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();

    // Enter asks again.
    await user.click(field);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(posts()).toHaveLength(2));
  });
});
