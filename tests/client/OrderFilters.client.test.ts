// @vitest-environment jsdom

import OrderFilters from '@/pages/admin/orders/components/OrderFilters';
import { screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

describe('OrderFilters', () => {
  it('shows empty date inputs when no date filter is set', () => {
    renderWithProviders(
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
      }),
    );
    const dates = document.querySelectorAll('input[type="date"]');
    expect(dates).toHaveLength(2);
    dates.forEach((d) => expect((d as HTMLInputElement).value).toBe(''));
    expect(screen.getByText(/clear/i)).toBeInTheDocument();
  });
});
