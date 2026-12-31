// @vitest-environment jsdom

import { useReportApprovalsWaiting } from '@/pages/components/admin/AdminBadgesContext';
import { useChatContext } from '@/pages/lib/ChatContext';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import useAdminBadges from '@/pages/lib/hooks/useAdminBadges';
import { useStalePrices } from '@/pages/lib/StalePricesContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('@/pages/lib/ChatContext', () => ({ useChatContext: vi.fn() }));
vi.mock('@/pages/lib/StalePricesContext', () => ({
  useStalePrices: vi.fn(),
}));

const COUNTS = '/api/approvals/counts';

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
    fetchMock.mockImplementation(async ({ path }: { path: string }) => ({
      success: true,
      data:
        path === COUNTS
          ? { waiting: 7, outdated: 2 }
          : { pagination: { total: 4 } },
    }));
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
    vi.mocked(useStalePrices).mockReturnValue({ staleCount: 2 } as never);
    // One open chat whose newest message is from a customer.
    vi.mocked(useChatContext).mockReturnValue({
      sessions: [{ status: 'PENDING', messages: [{ senderRole: 'FREE' }] }],
      loadSessions,
    } as never);
  });

  const asked = () => fetchMock.mock.calls.map(([call]) => call.path);

  it.each(['ADMIN', 'SUPERUSER'])(
    'counts orders, approvals, chats and prices for %s',
    async (grade) => {
      const { result } = renderAs(grade);
      await waitFor(() => expect(result.current.approvals).toBe(7));
      expect(result.current).toEqual({
        orders: 4,
        approvals: 7,
        chat: 1,
        prices: 2,
      });
      expect(asked().filter((path) => path === COUNTS)).toHaveLength(1);
      expect(loadSessions).toHaveBeenCalled();
    },
  );

  it('re-reads approvals each minute, keeping the number on a failure', async () => {
    vi.useFakeTimers();
    try {
      const { result } = renderAs('ADMIN');
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(result.current.approvals).toBe(7);

      vi.spyOn(console, 'error').mockImplementation(() => {});
      fetchMock.mockRejectedValue(new Error('offline'));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(asked().filter((path) => path === COUNTS)).toHaveLength(2);
      expect(result.current.approvals).toBe(7);
    } finally {
      vi.useRealTimers();
      vi.mocked(console.error).mockRestore?.();
    }
  });

  it('takes the number a page reports, without asking again', async () => {
    const { result } = renderAs('ADMIN');
    await waitFor(() => expect(result.current.approvals).toBe(7));
    const before = fetchMock.mock.calls.length;

    const page = renderHook(
      ({ waiting }) =>
        useReportApprovalsWaiting(
          waiting === undefined ? undefined : { waiting, outdated: 0 },
        ),
      { initialProps: { waiting: undefined as number | undefined } },
    );
    expect(result.current.approvals).toBe(7);
    page.rerender({ waiting: 5 });
    expect(result.current.approvals).toBe(5);
    expect(fetchMock.mock.calls.length).toBe(before);
  });

  it('counts orders and prices for a Helper and leaves chat alone', async () => {
    const { result } = renderAs('HELPER');
    await waitFor(() => expect(result.current.orders).toBe(4));
    expect(result.current).toEqual({
      orders: 4,
      approvals: 0,
      chat: 0,
      prices: 2,
    });
    expect(asked()).not.toContain(COUNTS);
    expect(loadSessions).not.toHaveBeenCalled();
  });

  it('asks nothing for a customer', () => {
    const { result } = renderAs('FREE');
    expect(result.current).toEqual({
      orders: 0,
      approvals: 0,
      chat: 0,
      prices: 0,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loadSessions).not.toHaveBeenCalled();
  });
});
