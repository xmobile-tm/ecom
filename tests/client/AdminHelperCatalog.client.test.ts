// @vitest-environment jsdom

/**
 * A HELPER opens the categories, brands and hidden products screens. Category
 * saves are sent for approval (or held, with nothing lost); brand order is not
 * theirs to change.
 */
import BrandOrderPage from '@/pages/admin/brands.page';
import CategoryHierarchyPage from '@/pages/admin/categories.page';
import HiddenProductsPage from '@/pages/admin/products/hidden.page';
import { fetchWithoutCreds, useFetchWithCreds } from '@/pages/lib/fetch';
import {
  reportHelperRefusal,
  subscribeHelperRefusal,
} from '@/pages/lib/helperRefusal';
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
  useFetchBlobWithCreds: vi.fn(),
}));
vi.mock('@/pages/lib/CategoryContext', () => {
  // One object, as the real context: a new list each render would reset the
  // parent picked in the form.
  const value = {
    categories: [] as never[],
    setCategories: vi.fn(),
    selectedCategoryId: 'c1',
    setSelectedCategoryId: vi.fn(),
  };
  return { useCategoryContext: () => value };
});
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

/** What the server answers to every write, seen as the fetch wrappers do. */
let answer: { status: number; code: string; message?: string };
const body = () => ({
  success: false,
  code: answer.code,
  message: answer.message,
  data: { holderName: 'Aman' },
});
let waitingCards: unknown[];

const newCategory = (id: string, name: string, parentId: string | null) => ({
  id: `s-${id}`,
  status: 'WAITING',
  action: 'category.create',
  kind: 'category',
  itemId: id,
  itemName: name,
  isMine: true,
  createdAt: '2026-12-01T00:00:00Z',
  lines: [] as never[],
  warnings: [] as never[],
  actions: { withdraw: true },
  wantedValue: {
    name: JSON.stringify({ en: name }),
    predecessorId: parentId,
    popular: false,
  },
});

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
  answer = { status: 202, code: 'SENT_FOR_APPROVAL' };
  waitingCards = [];
  fetchWithCreds.mockImplementation(async ({ method }: { method: string }) =>
    method === 'GET'
      ? {
          success: true,
          data: { items: waitingCards, total: waitingCards.length },
        }
      : reportHelperRefusal(body()),
  );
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
    ok: answer.status < 300,
    status: answer.status,
    json: async () => body(),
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
  it('sends a popular toggle and reorder without saying saved', async () => {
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

  it('closes the move dialog once sent for approval', async () => {
    const user = await openCategories();
    await user.click(
      screen.getAllByRole('button', { name: /change parent/i })[0],
    );
    const dialog = within(await screen.findByRole('dialog'));

    await user.click(dialog.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the move dialog open while another Helper holds it', async () => {
    answer = { status: 409, code: 'SUGGESTION_HELD' };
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

  it('closes the form of a new category sent for approval', async () => {
    const user = await openCategories();
    await user.click(screen.getByRole('button', { name: /add new category/i }));
    const name = await screen.findByRole('textbox', { name: /in english/i });
    await user.type(name, 'Watches');

    await user.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(refused).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'helperSentForApproval' }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('translates any other refusal and keeps the draft', async () => {
    answer = {
      status: 400,
      code: 'SUGGESTION_INVALID_OTHER',
      message:
        'A category with a similar name creates a duplicate URL. Please try another name.',
    };
    const user = await openCategories();
    await user.click(screen.getByRole('button', { name: /add new category/i }));
    const name = await screen.findByRole('textbox', { name: /in english/i });
    await user.type(name, 'Phones');

    await user.click(screen.getByRole('button', { name: /submit/i }));

    const alert = await screen.findByRole('alert', { hidden: true });
    expect(alert.textContent).toContain('already has this web address');
    expect((name as HTMLInputElement).value).toBe('Phones');
  });

  it('offers waiting new categories as parents, marked', async () => {
    waitingCards = [
      newCategory('new-b', 'Straps', 'new-a'),
      newCategory('new-a', 'Watches', 'c1'),
    ];
    const user = await openCategories();
    await screen.findByText('Straps');

    await user.click(
      screen.getAllByRole('button', { name: /change parent/i })[1],
    );
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('combobox'),
    );

    expect(
      screen.getAllByRole('option').map((option) => option.textContent),
    ).toEqual([
      expect.any(String),
      'Phones',
      '\u2014 Watches (waiting for approval)',
      '\u2014 \u2014 Straps (waiting for approval)',
    ]);
    await user.click(screen.getByRole('option', { name: /watches/i }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(fetchWithCreds).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'POST',
          body: {
            action: 'setParent',
            categoryId: 'c2',
            newPredecessorId: 'new-a',
          },
        }),
      ),
    );
  });

  it('adds a subcategory under a waiting one', async () => {
    waitingCards = [newCategory('new-a', 'Watches', null)];
    const user = await openCategories();
    await screen.findByText('Watches');
    await user.click(screen.getByRole('button', { name: /add new category/i }));
    await user.click(screen.getByRole('combobox', { name: /parent/i }));
    await user.click(
      await screen.findByRole('option', {
        name: /watches \(waiting for approval\)/i,
      }),
    );
    await user.type(
      screen.getByRole('textbox', { name: /in english/i }),
      'Straps',
    );

    await user.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const [, init] = fetchMock.mock.calls[0];
    expect((init.body as FormData).get('predecessorId')).toBe('new-a');
  });

  it('keeps a held new category in the open form', async () => {
    answer = { status: 409, code: 'SUGGESTION_HELD' };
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
