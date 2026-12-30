// @vitest-environment jsdom

import PriceList from '@/pages/admin/prices/list.page';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/admin/prices/priceList/usePriceListData', () => ({
  usePriceListData: () => ({
    allPrices: [] as never[],
    rates: [] as never[],
    brands: [] as never[],
    brandPriceIds: {},
  }),
}));
vi.mock('@/pages/admin/prices/priceList/PriceSelection', () => ({
  PriceSelectionFields: (): null => null,
  usePriceSelection: () => ({ mode: 'category', priceCount: 0 }),
}));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: unknown }) => children,
}));

function renderAs(grade: string) {
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'me', grade },
  } as never);
  renderWithProviders(createElement(PriceList));
}

describe('admin price list', () => {
  it.each(['HELPER', 'ADMIN', 'SUPERUSER'])(
    'offers the download to %s',
    (grade) => {
      renderAs(grade);
      expect(
        screen.getByRole('button', { name: 'Download prices' }),
      ).toBeTruthy();
    },
  );

  it('shows a customer nothing', () => {
    renderAs('FREE');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
