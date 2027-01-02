// @vitest-environment jsdom

import { fetchWithoutCreds, useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import OrdersPage from '@/pages/orders/index.page';
import { act, screen } from '@testing-library/react';
import { createElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({
  fetchWithoutCreds: vi.fn(),
  useFetchWithCreds: vi.fn(),
}));
vi.mock('@/pages/components/Layout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/pages/user/components/AccountNav', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/orders/components/OrderCard', () => ({
  default: ({ order }: { order: { id: string } }) =>
    createElement('div', null, order.id),
}));
vi.mock('@/pages/orders/components/OrderWebCard', () => ({
  default: ({ order }: { order: { id: string } }) =>
    createElement('div', null, order.id),
}));

describe('OrdersPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps the signed-in list when the earlier guest answer arrives late', async () => {
    let answerGuest: (value: unknown) => void = () => {};
    vi.mocked(fetchWithoutCreds).mockReturnValue(
      new Promise((resolve) => {
        answerGuest = resolve;
      }) as never,
    );
    vi.mocked(useFetchWithCreds).mockReturnValue(
      vi.fn(async () => ({
        success: true,
        data: {
          orders: [{ id: 'my-order', status: 'PENDING' }],
          pagination: { totalPages: 1, total: 1 },
        },
      })) as never,
    );
    vi.mocked(useUserContext).mockReturnValue({} as never);
    const view = renderWithProviders(createElement(OrdersPage));

    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u1' },
      accessToken: 'token',
    } as never);
    view.rerender(createElement(OrdersPage));
    expect(await screen.findByText('my-order')).toBeInTheDocument();

    await act(async () => answerGuest({ success: true, data: [] }));

    expect(screen.getByText('my-order')).toBeInTheDocument();
  });
});
