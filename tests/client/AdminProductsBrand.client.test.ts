// @vitest-environment jsdom

import ProductsOverview from '@/pages/admin/products/edit.page';
import { fetchBrands } from '@/pages/lib/apis';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('next/router', () => ({
  useRouter: () => ({ locale: 'en', query: {}, pathname: '/' }),
}));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({
  useFetchBlobWithCreds: vi.fn(),
  useFetchWithCreds: vi.fn(),
}));
vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: () => ({ categories: [] as never[] }),
}));
vi.mock('@/pages/lib/apis', () => ({
  fetchBrands: vi.fn(),
  fetchProducts: vi.fn(),
}));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: unknown }) => children,
}));
// Stands in for the product form, where the brand gets created.
vi.mock('@/pages/components/AddEditProductDialog', () => ({
  default: ({ handleClose }: { handleClose: () => void }) =>
    createElement('button', { type: 'button', onClick: handleClose }, 'close'),
}));

describe('admin products brands', { timeout: 20_000 }, () => {
  it('shows a brand created in the product form once it closes', async () => {
    const user = userEvent.setup();
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'me', grade: 'ADMIN' },
      accessToken: 'token',
    } as never);
    vi.mocked(useFetchWithCreds).mockReturnValue(
      vi.fn().mockResolvedValue({
        success: true,
        data: [
          {
            id: 'p1',
            name: 'Phone',
            categoryId: null,
            brandId: 'b1',
            isOutOfStock: false,
            isRecommended: false,
            updatedAt: '2026-12-24T00:00:00.000Z',
            basePriceTmt: null,
            basePriceIssue: 'noPrice',
            staleTier: null,
          },
        ],
      }) as never,
    );
    vi.mocked(fetchBrands)
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ id: 'b1', name: 'Freshbrand' }] as never);

    renderWithProviders(createElement(ProductsOverview));
    await screen.findByText('Phone');
    expect(screen.queryByText('Freshbrand')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Add new product' }));
    await user.click(screen.getByRole('button', { name: 'close' }));

    expect(await screen.findByText('Freshbrand')).toBeTruthy();
  });
});
