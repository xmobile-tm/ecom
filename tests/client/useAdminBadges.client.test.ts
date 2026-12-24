// @vitest-environment jsdom

import { useChatContext } from '@/pages/lib/ChatContext';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import useAdminBadges from '@/pages/lib/hooks/useAdminBadges';
import { useStalePrices } from '@/pages/lib/StalePricesContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('@/pages/lib/ChatContext', () => ({ useChatContext: vi.fn() }));
vi.mock('@/pages/lib/StalePricesContext', () => ({
  useStalePrices: vi.fn(),
}));

describe('useAdminBadges', () => {
  const fetchMock = vi.fn();
  const loadSessions = vi.fn();

  const renderAs = (grade: string) => {
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u', grade },
      accessToken: 'token',
    } as never);
    return renderHook(() => useAdminBadges());
  };

  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockResolvedValue({
      success: true,
      data: { pagination: { total: 4 } },
    });
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
    vi.mocked(useStalePrices).mockReturnValue({ staleCount: 2 } as never);
    // One open chat whose newest message is from a customer.
    vi.mocked(useChatContext).mockReturnValue({
      sessions: [{ status: 'PENDING', messages: [{ senderRole: 'FREE' }] }],
      loadSessions,
    } as never);
  });

  it('counts orders, chats and prices for an Admin', async () => {
    const { result } = renderAs('ADMIN');
    await waitFor(() => expect(result.current.orders).toBe(4));
    expect(result.current).toEqual({ orders: 4, chat: 1, prices: 2 });
    expect(loadSessions).toHaveBeenCalled();
  });

  it('counts orders and prices for a Helper and leaves chat alone', async () => {
    const { result } = renderAs('HELPER');
    await waitFor(() => expect(result.current.orders).toBe(4));
    expect(result.current).toEqual({ orders: 4, chat: 0, prices: 2 });
    expect(loadSessions).not.toHaveBeenCalled();
  });

  it('asks nothing for a customer', () => {
    const { result } = renderAs('FREE');
    expect(result.current).toEqual({ orders: 0, chat: 0, prices: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loadSessions).not.toHaveBeenCalled();
  });
});
