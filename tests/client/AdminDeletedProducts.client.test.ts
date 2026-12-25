// @vitest-environment jsdom

/** The deleted products page and restoring from it. */
import DeletedProductsPage from '@/pages/admin/products/deleted.page';
import type { DeletedProductItem } from '@/pages/api/product/deleted.page';
import useWaitingNewThings from '@/pages/components/admin/approvals/useWaitingNewThings';
import { fetchBrands } from '@/pages/lib/apis';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('next/router', () => ({
  useRouter: () => ({ locale: 'en', query: {}, pathname: '/' }),
}));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({
  fetchWithoutCreds: vi.fn(),
  useFetchWithCreds: vi.fn(),
}));
vi.mock('@/pages/lib/CategoryContext', () => {
  const value = {
    categories: [{ id: 'c2', name: '{"en":"Tablets"}' }],
  };
  return { useCategoryContext: () => value };
});
vi.mock('@/pages/lib/apis', () => ({ fetchBrands: vi.fn() }));
vi.mock(
  '@/pages/components/admin/approvals/useWaitingNewThings',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    default: vi.fn(),
  }),
);
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));

const item = (over: Partial<DeletedProductItem> = {}): DeletedProductItem => ({
  id: 'p1',
  name: '{"en":"Phone"}',
  imgUrl: null,
  deletedAt: '2026-12-20T10:00:00.000Z',
  category: {
    id: 'c1',
    path: ['{"en":"Devices"}', '{"en":"Phones"}'],
    deleted: false,
  },
  brand: { id: 'b1', name: 'Acme' },
  waitingRestore: null,
  ...over,
});

const bare = item({
  category: { id: 'c1', path: ['{"en":"Phones"}'], deleted: true },
  brand: null,
});

const fetchWithCreds = vi.fn();
let products: DeletedProductItem[];
let total: number;
let answer: object;

const signIn = (grade: string) =>
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'me', grade },
    accessToken: 'token',
  } as never);

beforeEach(() => {
  signIn('ADMIN');
  products = [item()];
  total = 1;
  answer = { success: true };
  vi.mocked(fetchBrands).mockResolvedValue([
    { id: 'b2', name: 'Globex' },
  ] as never);
  vi.mocked(useWaitingNewThings).mockReturnValue([]);
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  fetchWithCreds.mockReset();
  fetchWithCreds.mockImplementation(async ({ path }: { path: string }) => {
    if (path === '/api/product/restore') return answer;
    const page = Number(path.split('=')[1]);
    return {
      success: true,
      data: { products, total, page, hasMore: page * 20 < total },
    };
  });
});

const open = async () => {
  const user = userEvent.setup();
  renderWithProviders(createElement(DeletedProductsPage), { locale: 'en' });
  await screen.findByTestId('deleted-product');
  return user;
};

const askRestore = async () => {
  const user = await open();
  await user.click(screen.getByRole('button', { name: 'Restore: Phone' }));
  return { user, panel: within(await screen.findByRole('dialog')) };
};

const confirm = async () => {
  const { user, panel } = await askRestore();
  await user.click(panel.getByRole('button', { name: 'Restore' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
};

const posted = () =>
  fetchWithCreds.mock.calls
    .map(([call]) => call)
    .filter((call) => call.method === 'POST');

describe('deleted products page', { timeout: 20_000 }, () => {
  it('lists a product with its category, brand and deletion date', async () => {
    await open();

    const card = within(screen.getByTestId('deleted-product'));
    expect(card.getByText('Phone')).toBeTruthy();
    expect(card.getByText('Devices / Phones')).toBeTruthy();
    expect(card.getByText('Acme')).toBeTruthy();
    expect(card.getByText(/^Deleted on .*2026/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
  });

  it('says when there is nothing', async () => {
    products = [];
    total = 0;
    renderWithProviders(createElement(DeletedProductsPage));

    expect(await screen.findByText('No deleted products.')).toBeTruthy();
  });

  it('offers a retry when the list fails', async () => {
    fetchWithCreds.mockResolvedValueOnce({ success: false });
    const user = userEvent.setup();
    renderWithProviders(createElement(DeletedProductsPage));

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(await screen.findByTestId('deleted-product')).toBeTruthy();
  });

  it('pages through the list', async () => {
    total = 25;
    const user = await open();
    expect(screen.getByText('1 / 2')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('2 / 2')).toBeTruthy();
    expect(fetchWithCreds).toHaveBeenLastCalledWith(
      expect.objectContaining({ path: '/api/product/deleted?page=2' }),
    );
  });

  it('lets staff restore', async () => {
    await confirm();

    expect(posted()).toEqual([
      expect.objectContaining({
        path: '/api/product/restore',
        body: { productId: 'p1' },
      }),
    ]);
    expect(await screen.findByText('Product restored')).toBeTruthy();
    // Loaded again afterwards.
    expect(fetchWithCreds).toHaveBeenCalledTimes(3);
  });

  it('never says restored when a Helper restore only waits', async () => {
    signIn('HELPER');
    answer = { success: false, code: 'SENT_FOR_APPROVAL' };

    await confirm();

    expect(screen.queryByText('Product restored')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    await waitFor(() => expect(fetchWithCreds).toHaveBeenCalledTimes(3));
  });

  it('asks for a category and a brand when the product lacks them', async () => {
    products = [bare];
    const { user, panel } = await askRestore();

    await user.click(panel.getByRole('button', { name: 'Restore' }));
    expect(panel.getByText('Please select a brand')).toBeTruthy();
    expect(posted()).toEqual([]);

    await user.click(
      panel.getByRole('combobox', { name: /Select a category/ }),
    );
    await user.click(screen.getByRole('option', { name: 'Tablets' }));
    await user.click(panel.getByRole('combobox', { name: /Choose a brand/ }));
    await user.click(await screen.findByRole('option', { name: 'Globex' }));
    await user.click(panel.getByRole('button', { name: 'Restore' }));

    await waitFor(() =>
      expect(posted()[0]?.body).toEqual({
        productId: 'p1',
        categoryId: 'c2',
        brandId: 'b2',
      }),
    );
  });

  it('offers a Helper their waiting new brand', async () => {
    signIn('HELPER');
    products = [item({ brand: null })];
    vi.mocked(useWaitingNewThings).mockImplementation((kind) =>
      kind === 'brand'
        ? [
            {
              id: 'new-1',
              name: 'Initech',
              label: 'Initech (waiting)',
              parentId: null,
              value: undefined,
            },
          ]
        : [],
    );
    const { user, panel } = await askRestore();

    await user.click(panel.getByRole('combobox', { name: /Choose a brand/ }));

    expect(
      screen.getByRole('option', { name: 'Initech (waiting)' }),
    ).toBeTruthy();
  });

  it.each([
    ['productNotDeleted', /This product is not deleted/],
    ['brandNotFound', /Brand not found/],
    ['Category not found', /Category not found/],
    ['Product not found', /Product not found/],
    ["Couldn't restore the product", /Could not restore the product/],
  ])('translates "%s"', async (message, text) => {
    answer = { success: false, message };

    await confirm();

    expect((await screen.findByRole('alert')).textContent).toMatch(text);
  });

  it.each([
    ['HELPER', 'other', true],
    ['HELPER', 'me', false],
    ['ADMIN', 'other', false],
  ])(
    'shows a waiting restore to a %s (author %s)',
    async (grade, authorId, disabled) => {
      signIn(grade);
      products = [
        item({
          waitingRestore: {
            suggestionId: 's1',
            authorId,
            authorName: 'Aman',
          },
        }),
      ];
      await open();

      expect(
        screen.getByText('Restore waiting for approval (Aman)'),
      ).toBeTruthy();
      expect(
        screen
          .getByRole('button', { name: 'Restore: Phone' })
          .hasAttribute('disabled'),
      ).toBe(disabled);
    },
  );
});
