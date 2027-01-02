// @vitest-environment jsdom

/** A HELPER creates and renames brands; both wait for approval. */
import ProductsOverview from '@/pages/admin/products/edit.page';
import { fetchBrands, fetchProducts } from '@/pages/lib/apis';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { reportHelperRefusal } from '@/pages/lib/helperRefusal';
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
  useFetchBlobWithCreds: vi.fn(),
  useFetchWithCreds: vi.fn(),
}));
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

const sent = {
  success: false,
  code: 'SENT_FOR_APPROVAL',
  data: { suggestionIds: ['s1'], placeholderIds: ['new-1'] },
};

const fetchWithCreds = vi.fn();
/** What a POST or PUT of a brand answers. */
let answer: Record<string, unknown>;

beforeEach(() => {
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'me', grade: 'HELPER' },
    accessToken: 'token',
  } as never);
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  answer = sent;
  fetchWithCreds.mockReset();
  fetchWithCreds.mockImplementation(
    async ({ method, path }: { method: string; path: string }) => {
      if (method !== 'GET') return reportHelperRefusal(answer);
      return path.startsWith('/api/approvals')
        ? { success: true, data: { items: [], total: 0 } }
        : { success: true, data: [row] };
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
});

const openPage = async () => {
  const user = userEvent.setup();
  renderWithProviders(createElement(ProductsOverview));
  await screen.findByText('Phone');
  return user;
};

const openDialog = async () => {
  const user = await openPage();
  await user.click(screen.getByRole('button', { name: 'Edit' }));
  const dialog = await screen.findByRole('dialog');
  const form = within(dialog);
  await form.findByText('Acme');
  return { user, dialog, form };
};

const addInRow = async (name: string) => {
  const user = await openPage();
  await user.click(await screen.findByText('Acme'));
  await user.click(screen.getByRole('option', { name: /add brand/i }));
  await user.type(screen.getByPlaceholderText('Brand Name'), `${name}{Enter}`);
  return user;
};

describe('brands as a Helper', { timeout: 20_000 }, () => {
  it('selects a new row brand that waits for approval', async () => {
    await addInRow('Zeta');

    await screen.findByText('Zeta (waiting for approval)');
    expect(screen.queryByPlaceholderText('Brand Name')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('closes the row input when nothing changes', async () => {
    answer = { success: false, message: 'Network error' };
    await addInRow('Zeta');

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Failed to create brand',
    );
  });

  it('selects a new form brand that waits for approval', async () => {
    const { user, form } = await openDialog();
    const search = form.getByPlaceholderText('Search or add brand...');
    await user.type(search, 'Zeta');
    // The button next to the search field; the form has other "Add"s.
    const add = search.closest('.MuiTextField-root')!.nextElementSibling!;
    await user.click(add);

    const added = await form.findByText('Zeta (waiting for approval)');
    expect((search as HTMLInputElement).value).toBe('');
    expect(
      within(added.parentElement!).getByTestId('RadioButtonCheckedIcon'),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  const rename = async () => {
    const { user, form } = await openDialog();
    await user.click(form.getByTestId('EditIcon').closest('button')!);
    const field = form.getByDisplayValue('Acme');
    await user.clear(field);
    await user.type(field, 'Acme 2{Enter}');
    return { form, field };
  };

  it('closes a sent rename and keeps the live name', async () => {
    const { form } = await rename();

    await waitFor(() => expect(form.queryByDisplayValue('Acme 2')).toBeNull());
    expect(form.getByText('Acme')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps a rename another Helper holds', async () => {
    answer = {
      success: false,
      code: 'SUGGESTION_HELD',
      data: { holderName: 'Ann' },
    };
    const { field } = await rename();

    await waitFor(() =>
      expect(
        fetchWithCreds.mock.calls.some(([args]) => args.method === 'PUT'),
      ).toBe(true),
    );
    expect((field as HTMLInputElement).value).toBe('Acme 2');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('translates a refused name', async () => {
    answer = { success: false, message: 'Brand already exists' };
    await rename();

    // The open form hides the page's snackbar from the accessibility tree.
    const alert = await screen.findByRole('alert', { hidden: true });
    expect(alert.textContent).not.toContain('Brand already exists');
    expect(alert.textContent).not.toContain('approvalFailNameTaken');
  });
});
