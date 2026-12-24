// @vitest-environment jsdom

import OrderCard from '@/pages/admin/orders/components/OrderCard';
import OrderTable from '@/pages/admin/orders/components/OrderTable';
import OrdersPage from '@/pages/admin/orders/index.page';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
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

const order = (orderNumber: string, extra = {}) =>
  ({
    id: orderNumber,
    orderNumber,
    status: 'PENDING',
    totalPrice: '10',
    createdAt: '2026-12-15T08:00:00.000Z',
    userName: null,
    ...extra,
  }) as never;

const answer = (orderNumber: string) => ({
  success: true,
  data: {
    orders: [order(orderNumber)],
    pagination: { page: 1, limit: 20, total: 60, totalPages: 3 },
  },
});

const fetchWithCreds = vi.fn();
const paths = () => fetchWithCreds.mock.calls.map(([args]) => args.path);
const session = {
  user: { id: 'u1', grade: 'ADMIN' },
  accessToken: 'token',
};

beforeEach(() => {
  vi.mocked(useUserContext).mockReturnValue(session as never);
  vi.mocked(useRouter).mockReturnValue({ query: {}, push: vi.fn() } as never);
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  fetchWithCreds.mockReset();
  fetchWithCreds.mockResolvedValue(answer('ORD-1'));
});

describe('admin orders list names', () => {
  it('shows the name a guest typed in the table', () => {
    renderWithProviders(
      createElement(OrderTable, {
        orders: [order('ORD-1', { userName: 'Guest Name' })],
      }),
    );
    expect(screen.getByText('Guest Name')).toBeInTheDocument();
  });

  it('shows the name a guest typed on the phone card', () => {
    renderWithProviders(
      createElement(OrderCard, {
        order: order('ORD-1', { userName: 'Guest Name' }),
      }),
    );
    expect(screen.getByText(/Guest Name/)).toBeInTheDocument();
  });
});

describe('admin orders list dates', () => {
  it.each([
    ['ru', /15 дек\. 2026/],
    ['en', /Dec 15, 2026/],
    ['ch', /15 Dek 2026/],
  ])('are written in the site language (%s)', (locale, date) => {
    vi.mocked(useRouter).mockReturnValue({
      locale,
      query: {},
      push: vi.fn(),
    } as never);
    renderWithProviders(
      createElement(OrderTable, { orders: [order('ORD-1')] }),
    );
    expect(screen.getByText(date)).toBeInTheDocument();
  });
});

describe('admin orders list page', () => {
  it('applies the status from the address with a single request', async () => {
    vi.mocked(useRouter).mockReturnValue({
      query: { status: 'IN_PROGRESS' },
      push: vi.fn(),
    } as never);
    renderWithProviders(createElement(OrdersPage));

    await screen.findByText('ORD-1');
    expect(paths()).toEqual([
      '/api/order/admin?status=IN_PROGRESS&page=1&limit=20',
    ]);
  });

  it('ignores an unknown status in the address', async () => {
    vi.mocked(useRouter).mockReturnValue({
      query: { status: 'nope' },
      push: vi.fn(),
    } as never);
    renderWithProviders(createElement(OrdersPage));

    await screen.findByText('ORD-1');
    expect(paths()).toEqual(['/api/order/admin?page=1&limit=20']);
  });

  it('sends one request for page 1 when a filter changes on page 3', async () => {
    renderWithProviders(createElement(OrdersPage));
    await screen.findByText('ORD-1');
    fireEvent.click(screen.getByRole('button', { name: /page 3/i }));
    await screen.findByText('ORD-1');
    fetchWithCreds.mockClear();

    fireEvent.change(screen.getByLabelText(/date from/i), {
      target: { value: '2026-12-15' },
    });

    await screen.findByText('ORD-1');
    expect(paths()).toEqual([
      '/api/order/admin?dateFrom=2026-12-15&page=1&limit=20',
    ]);
  });

  it('drops an answer that arrives after a newer request', async () => {
    let answerOld: (value: unknown) => void = () => {};
    renderWithProviders(createElement(OrdersPage));
    await screen.findByText('ORD-1');
    fetchWithCreds.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answerOld = resolve;
        }),
    );
    fireEvent.click(screen.getByRole('button', { name: /page 3/i }));
    await waitFor(() => expect(fetchWithCreds).toHaveBeenCalledTimes(2));

    fetchWithCreds.mockResolvedValue(answer('ORD-NEW'));
    fireEvent.change(screen.getByLabelText(/date from/i), {
      target: { value: '2026-12-15' },
    });
    await screen.findByText('ORD-NEW');

    await act(async () => answerOld(answer('ORD-OLD')));
    expect(screen.queryByText('ORD-OLD')).not.toBeInTheDocument();
    expect(screen.getByText('ORD-NEW')).toBeInTheDocument();
  });
});

describe('admin orders list for a Helper', () => {
  it('loads the orders and does not send them home', async () => {
    const push = vi.fn();
    vi.mocked(useRouter).mockReturnValue({ query: {}, push } as never);
    vi.mocked(useUserContext).mockReturnValue({
      ...session,
      user: { id: 'u2', grade: 'HELPER' },
    } as never);
    renderWithProviders(createElement(OrdersPage));

    expect(await screen.findByText('ORD-1')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });
});
