// @vitest-environment jsdom

import AdminBadgesContextProvider, {
  useAdminBadges,
  useAdminNeedsAttention,
} from '@/pages/lib/AdminBadgesContext';
import { useChatContext } from '@/pages/lib/ChatContext';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useStalePrices } from '@/pages/lib/StalePricesContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { act, render, screen, waitFor } from '@testing-library/react';
import mockRouter from 'next-router-mock';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/ChatContext', () => ({ useChatContext: vi.fn() }));
vi.mock('@/pages/lib/StalePricesContext', () => ({ useStalePrices: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));

function Probe() {
  const { orders, chat, prices } = useAdminBadges();
  const attention = useAdminNeedsAttention();
  return createElement(
    'span',
    { 'data-testid': 'probe' },
    `${orders}/${chat}/${prices}/${attention}`,
  );
}

const renderProvider = () =>
  render(createElement(AdminBadgesContextProvider, null, createElement(Probe)));

const unanswered = {
  id: 's1',
  status: 'PENDING',
  messages: [{ id: 'm1', senderRole: 'FREE', isRead: false }],
};

describe('AdminBadgesContext', () => {
  const fetchMock = vi.fn();
  const loadSessions = vi.fn();

  const setup = ({ grade = 'ADMIN', orders = 0, chat = 0, prices = 0 }) => {
    fetchMock.mockResolvedValue({
      success: true,
      data: { pagination: { total: orders } },
    });
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u1', grade },
      accessToken: 'token',
    } as never);
    vi.mocked(useChatContext).mockReturnValue({
      sessions: Array.from({ length: chat }, () => unanswered),
      loadSessions,
    } as never);
    vi.mocked(useStalePrices).mockReturnValue({
      staleByProductId: {},
      staleCount: prices,
      refresh: vi.fn(),
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockRouter.setCurrentUrl('/');
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
  });

  it.each([
    ['new orders', { orders: 2 }, '2/0/0/true'],
    ['unanswered chats', { chat: 1 }, '0/1/0/true'],
    ['stale prices', { prices: 3 }, '0/0/3/true'],
    ['nothing', {}, '0/0/0/false'],
  ])('counts %s', async (_name, counts, expected) => {
    setup(counts);
    renderProvider();

    await waitFor(() =>
      expect(screen.getByTestId('probe')).toHaveTextContent(expected),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(loadSessions).toHaveBeenCalledTimes(1);
  });

  it('asks for nothing and stays at zero for a customer', () => {
    setup({ grade: 'FREE', orders: 2, chat: 1, prices: 3 });
    renderProvider();

    expect(screen.getByTestId('probe')).toHaveTextContent('0/0/0/false');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loadSessions).not.toHaveBeenCalled();
  });

  it('re-reads when entering the panel, not between shop pages', async () => {
    setup({ orders: 1 });
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId('probe')).toHaveTextContent('1/0/0/true'),
    );

    await act(async () => {
      await mockRouter.push('/favorites');
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await mockRouter.push('/admin/orders');
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('has no timer in the shop, only a re-read on a page change after 5 minutes', async () => {
    vi.useFakeTimers();
    try {
      setup({ orders: 1 });
      renderProvider();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6 * 60_000);
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await act(async () => {
        await mockRouter.push('/favorites');
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('re-reads once a minute inside the panel', async () => {
    mockRouter.setCurrentUrl('/admin');
    vi.useFakeTimers();
    try {
      setup({ orders: 1 });
      renderProvider();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2 * 60_000);
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
