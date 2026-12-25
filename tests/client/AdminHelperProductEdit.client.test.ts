// @vitest-environment jsdom

/**
 * A HELPER on the product screens: a save is sent for approval, or refused and
 * nothing is lost; their waiting new things can be picked.
 */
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

const waitingCard = (
  action: string,
  itemId: string,
  itemName: string,
  wantedValue: Record<string, unknown>,
) => ({
  id: `s-${itemId}`,
  action,
  itemId,
  itemName,
  wantedValue,
  status: 'WAITING',
  isMine: true,
  createdAt: '2026-12-24T00:00:00.000Z',
});

const price = (
  itemId: string,
  name: string,
  fields: Record<string, unknown> = {},
) =>
  waitingCard('price.create', itemId, name, {
    name,
    price: '5',
    priceInTmt: null,
    categoryId: null,
    productId: null,
    ...fields,
  });

const waiting: Record<string, unknown[]> = {
  category: [
    waitingCard('category.create', 'new-cat', 'Tablets', {
      name: '{"en":"Tablets"}',
      predecessorId: null,
    }),
  ],
  price: [
    price('new-free', 'Free one'),
    price('new-other', 'Other product', { productId: 'p9' }),
    price('new-elsewhere', 'Other category', { categoryId: 'c9' }),
  ],
};

const fetchWithCreds = vi.fn();
const fetchMock = vi.fn();

const answer = (status: number, body: Record<string, unknown>) =>
  fetchMock.mockImplementation(async () => ({
    status,
    json: async () => ({ success: false, ...body }),
  }));
const sent = () => answer(202, { code: 'SENT_FOR_APPROVAL', data: {} });
const writes = () =>
  fetchMock.mock.calls.filter(([, init]) => init?.method != null);
const refused = vi.fn();
let unsubscribe: () => void;

beforeEach(() => {
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'me', grade: 'HELPER' },
    accessToken: 'token',
  } as never);
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  fetchWithCreds.mockReset();
  fetchWithCreds.mockImplementation(
    async ({ method, path }: { method: string; path: string }) => {
      if (method !== 'GET') {
        return { success: false, message: 'helperChangeRefused' };
      }
      if (path.startsWith('/api/approvals/item')) {
        const itemType = new URL(path, 'http://x').searchParams.get('itemType');
        const items = waiting[itemType ?? ''] ?? [];
        return { success: true, data: { items, total: items.length } };
      }
      return { success: true, data: [row] };
    },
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

  it('clears a row edit that was sent for approval', async () => {
    sent();
    const user = await open();
    const [outOfStock] = screen.getAllByRole('checkbox');

    await user.click(outOfStock);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull(),
    );
    expect((outOfStock as HTMLInputElement).checked).toBe(false);
    expect(refused.mock.calls[0][0].key).toBe('helperSentForApproval');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps an invalid row edit and says why in words', async () => {
    answer(404, { code: 'SUGGESTION_INVALID', message: 'Category not found' });
    const user = await open();
    const [outOfStock] = screen.getAllByRole('checkbox');

    await user.click(outOfStock);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Category not found. It may have been deleted.',
    );
    expect((outOfStock as HTMLInputElement).checked).toBe(true);
  });

  it('closes the edit form once the change is sent', async () => {
    sent();
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const form = within(await screen.findByRole('dialog'));
    await form.findByText('Acme');
    await user.click(form.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['SUGGESTION_HELD', { data: { holderName: 'Ann' } }],
    ['SUGGESTION_NOTHING_CHANGED', {}],
    ['SUGGESTION_IMAGES_FULL', {}],
    ['SUGGESTION_LIMIT', {}],
  ])('keeps the edit form on %s', async (code, extra) => {
    answer(409, { code, ...extra });
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const form = within(await screen.findByRole('dialog'));
    await form.findByText('Acme');
    await user.click(form.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(refused).toHaveBeenCalled());
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('sends a new product without pictures, picking waiting things', async () => {
    sent();
    const user = await open();
    await user.click(screen.getByRole('button', { name: /add new product/i }));
    const form = within(await screen.findByRole('dialog'));
    await user.type(form.getByRole('textbox', { name: 'In English *' }), 'Tab');
    const [category, basePrice] = form.getAllByRole('combobox');
    await user.click(category);
    await user.click(
      screen.getByRole('option', { name: 'Tablets (waiting for approval)' }),
    );

    await user.click(basePrice);
    expect(screen.queryByRole('option', { name: /Other/ })).toBeNull();
    await user.click(
      screen.getByRole('option', {
        name: 'Free one (waiting for approval) — $5',
      }),
    );
    await user.click(await form.findByText('Acme'));
    await user.click(form.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const [[, init]] = writes();
    const body = init.body as FormData;
    expect(init.method).toBe('POST');
    expect(body.get('categoryId')).toBe('new-cat');
    expect(body.get('price')).toBe('[new-free]');
    expect(body.has('isRecommended')).toBe(false);
    expect(body.has('imageUrl0')).toBe(false);
  });

  it('shows the waiting name of a category staged in a row', async () => {
    sent();
    const user = await open();
    await user.click(screen.getByText('Phones'));
    await user.click(
      screen.getByRole('option', { name: 'Tablets (waiting for approval)' }),
    );

    expect(screen.getByText('Tablets (waiting for approval)')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText('Phones')).toBeTruthy());
    expect((writes()[0][1].body as FormData).get('categoryId')).toBe('new-cat');
  });
});
