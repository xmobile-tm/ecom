// @vitest-environment jsdom

import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { fetchBrands, fetchProducts } from '@/pages/lib/apis';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import EditProducts from '@/pages/admin/products/edit.page';
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '../helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({
  useFetchBlobWithCreds: vi.fn(),
  useFetchWithCreds: vi.fn(),
}));
vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: vi.fn(),
}));
vi.mock('@/pages/lib/apis', () => ({
  fetchBrands: vi.fn(),
  fetchProducts: vi.fn(),
}));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: unknown }) => children,
}));
// Stands in for the product form: only closing it matters here.
vi.mock('@/pages/components/AddEditProductDialog', async () => {
  const { createElement: h } = await import('react');
  return {
    default: ({ handleClose }: { handleClose: () => void }) =>
      h('button', { type: 'button', onClick: handleClose }, 'close form'),
  };
});

const PAGE_SIZE_KEY = 'editProductsPageSize';

const nameOf = (n: number) => `Item ${String(n).padStart(2, '0')}`;

const products = Array.from({ length: 25 }, (_, index) => ({
  id: `p${index + 1}`,
  name: nameOf(index + 1),
  categoryId: 'phones',
  brandId: null as string | null,
  // Only the last one, so the filter has to reach past the first page.
  isOutOfStock: index === 24,
  isRecommended: false,
  updatedAt: '2026-01-01T00:00:00.000Z',
  basePriceTmt: '100',
  basePriceIssue: null,
  staleTier: null,
  staleDays: null,
}));

const listMock = vi.fn();
const putMock = vi.fn();
let failingIds: string[] = [];

const putIds = () =>
  putMock.mock.calls.map(([url]) => String(url).split('productId=')[1]);

const rowNames = () =>
  screen.queryAllByText(/^Item \d\d$/).map((cell) => cell.textContent);

const rowOf = (name: string) => screen.getByText(name).closest('tr')!;

const outOfStockBox = (name: string) =>
  // The first checkbox of a row ticks it for a bulk move.
  within(rowOf(name)).getAllByRole('checkbox')[1] as HTMLInputElement;

const goToPage = (page: number) =>
  fireEvent.click(
    screen.getByRole('button', { name: new RegExp(`to page ${page}$`, 'i') }),
  );

const dialogButton = (name: string) =>
  within(screen.getByRole('dialog')).getByRole('button', { name });

const search = (value: string) =>
  fireEvent.change(screen.getByPlaceholderText('Search...'), {
    target: { value },
  });

const renderPage = async () => {
  renderWithProviders(createElement(EditProducts));
  await screen.findByText(nameOf(1));
};

beforeEach(() => {
  window.localStorage.clear();
  failingIds = [];
  listMock.mockReset();
  listMock.mockResolvedValue({ success: true, data: products });
  putMock.mockReset();
  putMock.mockImplementation(async (url: string) => {
    const id = url.split('productId=')[1];
    return {
      json: async () =>
        failingIds.includes(id)
          ? { success: false, message: 'failed' }
          : {
              success: true,
              data: {
                categoryId: 'phones',
                brandId: null as string | null,
                outOfStockAt: '2026-02-01T00:00:00.000Z',
                recommendedOrder: null as number | null,
                updatedAt: '2026-02-01T00:00:00.000Z',
              },
            },
    };
  });
  vi.stubGlobal('fetch', putMock);
  vi.mocked(useUserContext).mockReturnValue({
    user: { grade: 'ADMIN' },
    accessToken: 'token',
  } as never);
  // Only the product list is counted; waiting suggestions are read too.
  const fetchWithCreds = async ({ path }: { path: string }) =>
    path === '/api/product/admin-list'
      ? listMock()
      : { success: true, data: { items: [], total: 0 } };
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  vi.mocked(useCategoryContext).mockReturnValue({ categories: [] } as never);
  vi.mocked(fetchBrands).mockResolvedValue([]);
  vi.mocked(fetchProducts).mockResolvedValue([products[20]] as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Edit products pagination', () => {
  it('shows 20 per page and moves between pages', async () => {
    await renderPage();
    expect(rowNames()).toHaveLength(20);

    goToPage(2);
    expect(rowNames()).toEqual([21, 22, 23, 24, 25].map(nameOf));
  });

  it('remembers the page size under its own key', async () => {
    await renderPage();
    await userEvent.click(
      screen.getByRole('combobox', { name: 'Rows per page' }),
    );
    await userEvent.click(screen.getByRole('option', { name: '10' }));
    expect(rowNames()).toHaveLength(10);
    expect(window.localStorage.getItem(PAGE_SIZE_KEY)).toBe('10');

    cleanup();
    await renderPage();
    await waitFor(() => expect(rowNames()).toHaveLength(10));
  });

  it('searches all products and goes back to page 1', async () => {
    await renderPage();
    goToPage(2);

    search('Item 0');
    expect(rowNames()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map(nameOf));

    search('');
    expect(rowNames()[0]).toBe(nameOf(1));
  });

  it('applies filters to all products', async () => {
    await renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Out of stock only' }));

    expect(rowNames()).toEqual([nameOf(25)]);
  });

  it('keeps an edited row in a filtered list until it is saved', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Out of stock only' }));

    fireEvent.click(outOfStockBox(nameOf(25)));

    expect(rowNames()).toEqual([nameOf(25)]);
    expect(outOfStockBox(nameOf(25)).checked).toBe(false);
  });

  it('keeps the edit and the page when the change is cancelled', async () => {
    await renderPage();
    fireEvent.click(outOfStockBox(nameOf(1)));

    goToPage(2);
    fireEvent.click(dialogButton('Cancel'));

    expect(outOfStockBox(nameOf(1)).checked).toBe(true);
    expect(putMock).not.toHaveBeenCalled();
  });

  it('drops the edit on discard and moves on', async () => {
    await renderPage();
    fireEvent.click(outOfStockBox(nameOf(1)));

    goToPage(2);
    expect(screen.getByText(/unsaved product edits/)).toBeTruthy();
    fireEvent.click(dialogButton('Discard'));

    expect(screen.getByText(nameOf(21))).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(putMock).not.toHaveBeenCalled();
  });

  it('saves and then moves on', async () => {
    await renderPage();
    fireEvent.click(outOfStockBox(nameOf(1)));

    goToPage(2);
    fireEvent.click(dialogButton('Save'));

    await screen.findByText(nameOf(21));
    expect(putIds()).toEqual(['p1']);
  });

  // Holds the save request open until the returned function is called.
  const holdSave = () => {
    const respond = putMock.getMockImplementation()!;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    putMock.mockImplementation(async (url: string) => {
      await gate;
      return respond(url);
    });
    return () => release();
  };

  it('keeps the dialog open until the save finishes', async () => {
    await renderPage();
    fireEvent.click(outOfStockBox(nameOf(1)));
    const finishSave = holdSave();

    goToPage(2);
    fireEvent.click(dialogButton('Save'));

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByText(nameOf(21))).toBeNull();
    finishSave();
    await screen.findByText(nameOf(21));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('stays on the page when cancelled during the save', async () => {
    await renderPage();
    fireEvent.click(outOfStockBox(nameOf(1)));
    const finishSave = holdSave();

    goToPage(2);
    fireEvent.click(dialogButton('Save'));
    fireEvent.click(dialogButton('Cancel'));
    finishSave();
    await screen.findByRole('alert');

    expect(screen.queryByText(nameOf(21))).toBeNull();
    expect(putIds()).toEqual(['p1']);
  });

  it('stays on the page and keeps only the failed edits', async () => {
    failingIds = ['p2'];
    await renderPage();
    fireEvent.click(outOfStockBox(nameOf(1)));
    fireEvent.click(outOfStockBox(nameOf(2)));

    goToPage(2);
    fireEvent.click(dialogButton('Save'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await screen.findByRole('alert');

    expect(screen.queryByText(nameOf(21))).toBeNull();
    putMock.mockClear();
    failingIds = [];
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(putIds()).toEqual(['p2']));
  });

  it('keeps only the edit whose request never got through', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderPage();
    fireEvent.click(outOfStockBox(nameOf(1)));
    fireEvent.click(outOfStockBox(nameOf(2)));
    const respond = putMock.getMockImplementation()!;
    putMock.mockImplementation(async (url: string) => {
      if (url.endsWith('=p2')) throw new TypeError('Failed to fetch');
      return respond(url);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('alert');

    putMock.mockClear();
    putMock.mockImplementation(respond);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(putIds()).toEqual(['p2']));
  });

  it('saves edits that a search has moved off screen', async () => {
    await renderPage();
    fireEvent.click(outOfStockBox(nameOf(1)));
    search(nameOf(25));
    fireEvent.click(outOfStockBox(nameOf(25)));

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(putIds()).toEqual(['p1', 'p25']));
  });

  it('keeps the page when products reload after the edit form', async () => {
    await renderPage();
    goToPage(2);

    fireEvent.click(within(rowOf(nameOf(21))).getByTitle('Edit'));
    fireEvent.click(await screen.findByText('close form'));
    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(2));

    expect(rowNames()[0]).toBe(nameOf(21));
  });
});
