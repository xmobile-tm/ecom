// @vitest-environment jsdom

/** Deleting a product or category from the admin screens. */
import CategoryHierarchyPage from '@/pages/admin/categories.page';
import ProductsOverview from '@/pages/admin/products/edit.page';
import { fetchBrands } from '@/pages/lib/apis';
import { fetchWithoutCreds, useFetchWithCreds } from '@/pages/lib/fetch';
import { subscribeHelperRefusal } from '@/pages/lib/helperRefusal';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  const value = { categories: [] as never[] };
  return { useCategoryContext: () => value };
});
vi.mock('@/pages/lib/apis', () => ({
  fetchBrands: vi.fn(),
  fetchProducts: vi.fn(),
}));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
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

const fetchWithCreds = vi.fn();
const fetchMock = vi.fn();
const announced = vi.fn();
let unsubscribe: () => void;

const answer = (status: number, json: object) =>
  fetchMock.mockResolvedValue({
    ok: status < 300,
    status,
    json: async () => json,
  });

const signIn = (grade: string) =>
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'me', grade },
    accessToken: 'token',
    isLoading: false,
  } as never);

beforeEach(() => {
  signIn('ADMIN');
  vi.mocked(fetchBrands).mockResolvedValue([]);
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  fetchWithCreds.mockReset();
  fetchWithCreds.mockImplementation(async ({ path }: { path: string }) =>
    path === '/api/product/admin-list'
      ? { success: true, data: [product] }
      : { success: true, data: { items: [], total: 0 } },
  );
  vi.mocked(fetchWithoutCreds).mockReset();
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
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  announced.mockReset();
  unsubscribe = subscribeHelperRefusal(announced);
});

afterEach(() => {
  unsubscribe();
  vi.unstubAllGlobals();
});

const screens = [
  {
    screenName: 'products',
    page: ProductsOverview,
    row: 'Phone',
    url: '/api/product?productId=p1',
    done: 'Product successfully deleted!',
    banner: 'productHasActiveBanner',
    bannerText: /This product has an active promo banner/,
  },
  {
    screenName: 'categories',
    page: CategoryHierarchyPage,
    row: 'Phones',
    url: '/api/category?categoryId=c1',
    done: 'Category deleted successfully!',
    banner: 'categoryHasActiveBanner',
    bannerText: /This category has an active promo banner/,
  },
];

describe.each(screens)(
  'deleting on the $screenName screen',
  { timeout: 20_000 },
  ({ page, row, url, done, banner, bannerText }) => {
    const ask = async () => {
      const user = userEvent.setup();
      renderWithProviders(createElement(page));
      await user.click(
        await screen.findByRole('button', { name: `Delete: ${row}` }),
      );
      const panel = within(await screen.findByRole('dialog'));
      return { user, panel };
    };
    const confirm = async () => {
      const { user, panel } = await ask();
      await user.click(panel.getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    };
    const alertText = async () =>
      (await screen.findByRole('alert', { hidden: true })).textContent;

    it('does nothing when cancelled', async () => {
      const { user, panel } = await ask();
      expect(panel.queryByText('This will be sent for approval.')).toBeNull();

      await user.click(panel.getByRole('button', { name: 'Cancel' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('lets staff delete', async () => {
      answer(200, { success: true });
      vi.mocked(fetchWithoutCreds).mockResolvedValueOnce({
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
      vi.mocked(fetchWithoutCreds).mockResolvedValue({
        success: true,
        message: '',
        data: [] as never,
      });

      await confirm();

      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(url),
        expect.objectContaining({ method: 'DELETE' }),
      );
      expect(await alertText()).toContain(done);
      await waitFor(() =>
        expect(
          screen.queryByRole('button', {
            name: `Delete: ${row}`,
            hidden: true,
          }),
        ).toBeNull(),
      );
    });

    it('keeps the row of a Helper delete sent for approval', async () => {
      signIn('HELPER');
      answer(202, { success: false, code: 'SENT_FOR_APPROVAL' });
      const { user, panel } = await ask();
      expect(panel.getByText('This will be sent for approval.')).toBeTruthy();

      await user.click(panel.getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

      expect(announced).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'helperSentForApproval' }),
      );
      expect(screen.queryByRole('alert', { hidden: true })).toBeNull();
      expect(screen.getByText(row)).toBeTruthy();
    });

    it('says a Helper waiting suggestion was withdrawn', async () => {
      signIn('HELPER');
      answer(200, { success: true, data: { replaced: ['s1'] } });

      await confirm();

      expect(await alertText()).toContain(
        'Your waiting suggestion was withdrawn.',
      );
    });

    it('translates an active banner refusal', async () => {
      answer(409, { success: false, message: banner });

      await confirm();

      expect(await alertText()).toMatch(bannerText);
      expect(screen.getByText(row)).toBeTruthy();
    });
  },
);
