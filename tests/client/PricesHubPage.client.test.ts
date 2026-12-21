// @vitest-environment jsdom

import PricesHubPage from '@/pages/admin/prices/index.page';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useStalePrices } from '@/pages/lib/StalePricesContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor } from '@testing-library/react';
import { createElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('@/pages/lib/StalePricesContext', () => ({
  useStalePrices: vi.fn(),
}));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));

const fetchWithCreds = vi.fn();

const setUp = (stale: Record<string, { tier: string; days: number }>) => {
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'u1', grade: 'ADMIN' },
    accessToken: 'token',
  } as never);
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  vi.mocked(useStalePrices).mockReturnValue({
    staleByProductId: stale,
    staleCount: Object.keys(stale).length,
    refresh: vi.fn(),
  } as never);
  fetchWithCreds.mockResolvedValue({
    success: true,
    data: [
      { id: 1, currency: 'TMT', rate: 19.5, isDefault: true },
      { id: 2, currency: 'USD', rate: 1, isDefault: true },
    ],
  });
  return renderWithProviders(createElement(PricesHubPage));
};

describe('prices hub page', () => {
  beforeEach(() => fetchWithCreds.mockReset());

  it('shows the default TMT dollar rate', async () => {
    setUp({});
    await waitFor(() =>
      expect(screen.getByTestId('prices-rate-card').textContent).toContain(
        '1 USD = 19.5 TMT',
      ),
    );
  });

  it('splits stale prices by tier', () => {
    setUp({
      a: { tier: 'red', days: 100 },
      b: { tier: 'orange', days: 40 },
      c: { tier: 'orange', days: 35 },
    });
    expect(screen.getByTestId('stale-red-count').textContent).toBe('1');
    expect(screen.getByTestId('stale-orange-count').textContent).toBe('2');
  });

  it('links to the four price tools', () => {
    setUp({});
    const hrefs = screen
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual([
      '/admin/prices/update',
      '/admin/prices/bulk-upload',
      '/admin/prices/list',
      '/admin/prices/colors',
    ]);
  });
});
