// @vitest-environment jsdom

/** A HELPER looks at order detail and analytics, and changes nothing. */
import AdminAnalyticsPage from '@/pages/admin/analytics/index.page';
import OrderDetailPage from '@/pages/admin/orders/[id].page';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen } from '@testing-library/react';
import { useRouter } from 'next/router';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('next/router', () => ({ useRouter: vi.fn() }));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/pages/admin/orders/components/OrderBackButton', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/admin/analytics/AnalyticsDashboard', () => ({
  default: () => 'dashboard',
}));

const order = {
  id: 'o1',
  orderNumber: 'ORD-1',
  status: 'PENDING',
  deliveryMethod: 'COURIER',
  deliveryAddress: 'Street 1',
  deliveryPhone: '+99360000000',
  totalPrice: '10',
  createdAt: '2026-12-15T08:00:00.000Z',
  updatedAt: '2026-12-15T08:00:00.000Z',
  items: [{ id: 'i1', quantity: 1, productName: 'Phone', productPrice: '10' }],
};

const fetchWithCreds = vi.fn();
const push = vi.fn();
const signIn = (grade: string) =>
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'u1', grade },
    accessToken: 'token',
    isLoading: false,
  } as never);

beforeEach(() => {
  push.mockReset();
  vi.mocked(useRouter).mockReturnValue({ query: { id: 'o1' }, push } as never);
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  fetchWithCreds.mockReset();
  fetchWithCreds.mockResolvedValue({ success: true, data: order });
});

const actions = [/update status/i, /update notes/i, /set delivery price/i];

describe('admin order detail', () => {
  it('shows a Helper the order with no actions', async () => {
    signIn('HELPER');
    renderWithProviders(createElement(OrderDetailPage));

    expect(await screen.findByText('ORD-1')).toBeInTheDocument();
    expect(screen.getByText('Street 1')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('keeps the actions for an Admin', async () => {
    signIn('ADMIN');
    renderWithProviders(createElement(OrderDetailPage));

    await screen.findByText('ORD-1');
    actions.forEach((name) =>
      expect(screen.getByRole('button', { name })).toBeInTheDocument(),
    );
  });
});

describe('admin analytics page', () => {
  it.each(['HELPER', 'ADMIN'])('opens for %s', (grade) => {
    signIn(grade);
    renderWithProviders(createElement(AdminAnalyticsPage));

    expect(screen.getByText('dashboard')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('sends a customer home', () => {
    signIn('FREE');
    renderWithProviders(createElement(AdminAnalyticsPage));

    expect(screen.queryByText('dashboard')).not.toBeInTheDocument();
    expect(push).toHaveBeenCalledWith('/');
  });
});
