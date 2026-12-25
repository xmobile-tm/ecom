// @vitest-environment jsdom

import OrderFilters from '@/pages/admin/orders/components/OrderFilters';
import { screen } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const platform = vi.hoisted(() => ({ value: 'web' as 'mobile' | 'web' }));
vi.mock('@/pages/lib/PlatformContext', async () => ({
  ...(await vi.importActual<typeof import('@/pages/lib/PlatformContext')>(
    '@/pages/lib/PlatformContext',
  )),
  usePlatform: () => platform.value,
}));

const filters = () =>
  createElement(OrderFilters, {
    status: undefined,
    searchKeyword: '',
    dateFrom: '',
    dateTo: '',
    onStatusChange: vi.fn(),
    onSearchKeywordChange: vi.fn(),
    onDateFromChange: vi.fn(),
    onDateToChange: vi.fn(),
    onClear: vi.fn(),
  });

describe('OrderFilters', () => {
  beforeEach(() => {
    platform.value = 'web';
  });

  // The server renders mobile, where the panel starts collapsed, and web has
  // no button to open it.
  it('opens when a desktop switches from the server layout', async () => {
    platform.value = 'mobile';
    const { rerender, container } = renderWithProviders(filters());
    const panel = container.querySelector('.MuiCollapse-root')!;
    expect(panel).toHaveClass('MuiCollapse-hidden');

    platform.value = 'web';
    rerender(filters());

    expect(panel).not.toHaveClass('MuiCollapse-hidden');
  });

  it('shows empty date inputs when no date filter is set', () => {
    renderWithProviders(filters());
    const dates = document.querySelectorAll('input[type="date"]');
    expect(dates).toHaveLength(2);
    dates.forEach((d) => expect((d as HTMLInputElement).value).toBe(''));
    expect(screen.getByText(/clear/i)).toBeInTheDocument();
  });
});
