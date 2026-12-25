// @vitest-environment jsdom

/**
 * A HELPER opens the categories, brands and hidden products screens. Category
 * saves are refused with nothing lost; brand order is not theirs to change.
 */
import BrandOrderPage from '@/pages/admin/brands.page';
import CategoryHierarchyPage from '@/pages/admin/categories.page';
import HiddenProductsPage from '@/pages/admin/products/hidden.page';
import { fetchWithoutCreds, useFetchWithCreds } from '@/pages/lib/fetch';
import { subscribeHelperRefusal } from '@/pages/lib/helperRefusal';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const push = vi.fn();
vi.mock('next/router', () => ({
  useRouter: () => ({ locale: 'en', push, query: {}, pathname: '/' }),
}));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({
  fetchWithoutCreds: vi.fn(),
  useFetchWithCreds: vi.fn(),
}));
vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: () => ({
    categories: [] as never[],
    setCategories: vi.fn(),
    selectedCategoryId: 'c1',
    setSelectedCategoryId: vi.fn(),
  }),
}));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));

const category = (id: string, name: string) => ({
  id,
  name: `{"en":"${name}"}`,
  predecessorId: null as null,
  popular: false,
  successorCategories: [] as never[],
});

const fetchWithCreds = vi.fn();
const fetchMock = vi.fn();
const refused = vi.fn();
let unsubscribe: () => void;

const signIn = (grade: string) =>
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'me', grade },
    accessToken: 'token',
    isLoading: false,
  } as never);

beforeEach(() => {
  signIn('HELPER');
  push.mockReset();
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  fetchWithCreds.mockReset();
  fetchWithCreds.mockImplementation(async () => ({
    success: false,
    code: 'HELPER_NEEDS_APPROVAL',
  }));
  vi.mocked(fetchWithoutCreds).mockImplementation(async (path) => ({
    success: true,
    message: '',
    data: (path === '/api/brand'
      ? [
          { id: 'b1', name: 'Acme' },
          { id: 'b2', name: 'Zeta' },
        ]
      : [category('c1', 'Phones'), category('c2', 'Tablets')]) as never,
  }));
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => ({
    ok: false,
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

const openCategories = async () => {
  const user = userEvent.setup();
  renderWithProviders(createElement(CategoryHierarchyPage));
  await screen.findByText('Phones');
  expect(push).not.toHaveBeenCalled();
  return user;
};

describe('categories as a Helper', { timeout: 20_000 }, () => {
  it('leaves a refused popular toggle and reorder as they were', async () => {
    const user = await openCategories();
    const [star] = screen.getAllByRole('button', { name: /popular/i });

    await user.click(star);
    await user.click(screen.getAllByRole('button', { name: /move.*down/i })[0]);

    // Both changes were sent; the other request reads the waiting suggestions.
    await waitFor(() =>
      expect(
        fetchWithCreds.mock.calls.filter(([call]) => call.method === 'POST'),
      ).toHaveLength(2),
    );
    expect(star.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the move dialog open after a refusal', async () => {
    const user = await openCategories();
    await user.click(
      screen.getAllByRole('button', { name: /change parent/i })[0],
    );
    const dialog = within(await screen.findByRole('dialog'));

    await user.click(dialog.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(fetchWithCreds).toHaveBeenCalled());
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps a refused new category in the open form', async () => {
    const user = await openCategories();
    await user.click(screen.getByRole('button', { name: /add new category/i }));
    const name = await screen.findByRole('textbox', { name: /in english/i });
    await user.type(name, 'Watches');

    await user.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => expect(refused).toHaveBeenCalled());
    expect((name as HTMLInputElement).value).toBe('Watches');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('brands', () => {
  it('shows a Helper the list without reorder arrows', async () => {
    renderWithProviders(createElement(BrandOrderPage));

    await screen.findByText('Acme');
    expect(screen.queryByRole('button', { name: /move/i })).toBeNull();
    expect(screen.queryByText(/use the arrows/i)).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it('keeps the arrows for an Admin', async () => {
    signIn('ADMIN');
    renderWithProviders(createElement(BrandOrderPage));

    await screen.findByText('Acme');
    expect(screen.getAllByRole('button', { name: /move/i })).toHaveLength(4);
  });
});

describe('hidden products as a Helper', () => {
  it('loads the groups', async () => {
    fetchWithCreds.mockResolvedValue({
      success: true,
      data: [{ reason: 'noImage', count: 0, items: [] }],
    });
    renderWithProviders(createElement(HiddenProductsPage));

    expect(await screen.findByTestId('hidden-group-noImage')).toBeTruthy();
  });
});
