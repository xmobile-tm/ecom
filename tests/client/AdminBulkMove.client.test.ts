// @vitest-environment jsdom

/** Moving several products to a category from the admin products screen. */
import ProductsOverview from '@/pages/admin/products/edit.page';
import { fetchBrands } from '@/pages/lib/apis';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/components/admin/approvals/WaitingSuggestionsNote', () => ({
  default: ({ refreshKey }: { refreshKey?: number }) =>
    `[waiting ${refreshKey}]`,
  WaitingSuggestionsView: (): null => null,
}));
vi.mock('next/router', () => ({
  useRouter: () => ({ locale: 'en', query: {}, pathname: '/', push: vi.fn() }),
}));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({
  useFetchBlobWithCreds: vi.fn(),
  fetchWithoutCreds: vi.fn(),
  useFetchWithCreds: vi.fn(),
}));
vi.mock('@/pages/lib/CategoryContext', () => {
  const value = {
    categories: [
      { id: 'c1', name: '{"en":"Phones"}', successorCategories: [] as never[] },
      { id: 'c2', name: '{"en":"Tablets"}', successorCategories: [] },
    ],
  };
  return { useCategoryContext: () => value };
});
vi.mock('@/pages/lib/apis', () => ({
  fetchBrands: vi.fn(),
  fetchProducts: vi.fn(),
}));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));

const product = (n: number) => ({
  id: `p${n}`,
  name: `{"en":"Item ${String(n).padStart(2, '0')}"}`,
  categoryId: 'c1',
  brandId: 'b1',
  isOutOfStock: false,
  isRecommended: false,
  updatedAt: '2026-12-24T00:00:00.000Z',
  basePriceTmt: '10',
  basePriceIssue: null as null,
  staleTier: null as null,
});

const fetchWithCreds = vi.fn();
let products = [product(1), product(2)];
let moveAnswer: object;

const signIn = (grade: string) =>
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'me', grade },
    accessToken: 'token',
    isLoading: false,
  } as never);

const calls = (path: string) =>
  fetchWithCreds.mock.calls.filter(([request]) => request.path === path);

beforeEach(() => {
  signIn('ADMIN');
  products = [product(1), product(2)];
  vi.mocked(fetchBrands).mockResolvedValue([]);
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  fetchWithCreds.mockReset();
  fetchWithCreds.mockImplementation(async ({ path }: { path: string }) => {
    if (path === '/api/product/admin-list') {
      return { success: true, data: products };
    }
    if (path === '/api/product/move') return moveAnswer;
    return { success: true, data: { items: [], total: 0 } };
  });
});

const render = async () => {
  const user = userEvent.setup();
  renderWithProviders(createElement(ProductsOverview));
  await screen.findByRole('checkbox', { name: 'Select Item 01' });
  return user;
};

const moveAll = async () => {
  const user = await render();
  await user.click(
    screen.getByRole('checkbox', { name: 'Select all products' }),
  );
  expect(screen.getByText('2 selected')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Move to category' }));
  const panel = within(await screen.findByRole('dialog'));
  await user.click(panel.getByRole('combobox'));
  await user.click(await screen.findByRole('option', { name: 'Tablets' }));
  expect(panel.getByText('Move 2 products to «Tablets»?')).toBeTruthy();
  await user.click(panel.getByRole('button', { name: 'Move to category' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  return user;
};

describe('bulk move on the products screen', { timeout: 30_000 }, () => {
  it('shows staff the counts and why some were refused', async () => {
    moveAnswer = {
      success: true,
      data: {
        results: [
          { id: 'p1', name: 'Item 01', result: 'moved' },
          {
            id: 'p2',
            name: 'Item 02',
            result: 'refused',
            reason: 'Category not found',
          },
        ],
      },
    };

    await moveAll();

    expect(calls('/api/product/move')[0][0].body).toEqual({
      productIds: ['p1', 'p2'],
      categoryId: 'c2',
    });
    expect(
      screen.getByText(/Moved: 1\. Already there: 0\. .*Refused: 1\./),
    ).toBeTruthy();
    expect(screen.getByRole('listitem').textContent).toMatch(
      /^Item 02 — .*[Cc]ategory/,
    );
    expect(screen.queryByText('2 selected')).toBeNull();
    expect(calls('/api/product/admin-list')).toHaveLength(2);
    expect(screen.getByText('[waiting 1]')).toBeTruthy();
  });

  it("never says moved for a Helper's move sent for approval", async () => {
    signIn('HELPER');
    moveAnswer = {
      success: false,
      code: 'SENT_FOR_APPROVAL',
      message: 'helperSentForApproval',
    };

    await moveAll();

    expect(screen.queryByText('2 selected')).toBeNull();
    expect(screen.queryByText(/Moved/)).toBeNull();
    // The admin layout announces it: no second toast here.
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the selection when the move fails', async () => {
    moveAnswer = { success: false, message: "Couldn't move the products" };

    await moveAll();

    expect(screen.getByText('2 selected')).toBeTruthy();
    expect(
      (await screen.findByRole('alert', { hidden: true })).textContent,
    ).toContain('Could not move the products.');
    // Some may have moved before the failure, so the list is read again.
    expect(calls('/api/product/admin-list')).toHaveLength(2);
  });

  it('takes at most 50', async () => {
    products = Array.from({ length: 51 }, (_, i) => product(i + 1));
    const user = await render();

    await user.click(
      screen.getByRole('checkbox', { name: 'Select all products' }),
    );

    expect(screen.getByText('50 selected')).toBeTruthy();
    expect(screen.getByText('Up to 50 products at a time.')).toBeTruthy();
    const last = screen.getByRole('checkbox', {
      name: 'Select Item 51',
    }) as HTMLInputElement;
    await user.click(last);
    expect(last.checked).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByText(/selected/)).toBeNull();
  });

  it('unticks rows that a filter hides', async () => {
    const user = await render();
    await user.click(
      screen.getByRole('checkbox', { name: 'Select all products' }),
    );

    await user.type(screen.getByPlaceholderText('Search...'), 'Item 02');

    expect(screen.getByText('1 selected')).toBeTruthy();
  });
});
