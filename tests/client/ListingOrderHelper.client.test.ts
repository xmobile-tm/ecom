// @vitest-environment jsdom

/** The listing order tab: a HELPER looks, staff can change it. */
import RecommendedProductsAdminPage from '@/pages/admin/recommended.page';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { fireEvent, screen, within } from '@testing-library/react';
import { useRouter } from 'next/router';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('next/router', () => ({ useRouter: vi.fn() }));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('@/pages/lib/apis', () => ({ fetchProducts: vi.fn() }));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: () => ({
    categories: [{ id: 'c1', name: JSON.stringify({ en: 'Phones' }) }],
  }),
}));

const product = (id: string, name: string, listingRank: number | null) => ({
  id,
  slug: id,
  name: JSON.stringify({ en: name }),
  categoryName: JSON.stringify({ en: 'Phones' }),
  imgUrl: `/media/${id}.webp`,
  isOutOfStock: false,
  listingRank,
});

const fetchWithCreds = vi.fn();

const openCategory = async (grade: string) => {
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'u1', grade },
    accessToken: 'token',
    isLoading: false,
  } as never);
  renderWithProviders(createElement(RecommendedProductsAdminPage), {
    locale: 'en',
  });
  fireEvent.mouseDown(screen.getByRole('combobox'));
  fireEvent.click(
    within(screen.getByRole('listbox')).getByRole('option', { name: 'Phones' }),
  );
  await screen.findByText('Ranked phone');
};

describe('listing order tab', () => {
  beforeEach(() => {
    vi.mocked(useRouter).mockReturnValue({
      query: { tab: 'order' },
      locale: 'en',
    } as never);
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
    fetchWithCreds.mockReset();
    fetchWithCreds.mockImplementation(async ({ path }: { path: string }) => ({
      success: true,
      data: path.includes('listing-rank')
        ? {
            ranked: [product('p1', 'Ranked phone', 7)],
            nextRank: 8,
            unranked: [product('p2', 'Other phone', null)],
            unrankedHasMore: false,
          }
        : [],
    }));
  });

  it('shows a Helper both lists and the number, with no controls', async () => {
    await openCategory('HELPER');

    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('Other phone')).toBeInTheDocument();
    ['Save', 'Add', 'Remove', 'Move up', 'Move down'].forEach((name) =>
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole('textbox', { name: 'Number' }),
    ).not.toBeInTheDocument();
    // Looking things up is still allowed.
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });

  it('keeps every control for an Admin', async () => {
    await openCategory('ADMIN');

    ['Save', 'Add', 'Remove', 'Move up', 'Move down'].forEach((name) =>
      expect(screen.getByRole('button', { name })).toBeInTheDocument(),
    );
    expect(screen.getByRole('textbox', { name: 'Number' })).toHaveValue('7');
  });
});
