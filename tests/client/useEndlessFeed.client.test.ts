// @vitest-environment jsdom

import type { ProductFeedRequest } from '@/pages/lib/apis';
import {
  clearFeedSnapshots,
  useEndlessFeed,
} from '@/pages/lib/hooks/useEndlessFeed';
import { act, renderHook, waitFor } from '@testing-library/react';
import mockRouter from 'next-router-mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchProductFeed } = vi.hoisted(() => ({
  fetchProductFeed: vi.fn(),
}));
vi.mock('@/pages/lib/apis', () => ({ fetchProductFeed }));

const session = vi.hoisted(() => ({
  current: { user: null } as {
    user: { id: string; grade: string } | null;
    accessToken?: string;
  },
}));
vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => session.current,
}));

const products = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `${prefix}${i}`,
    name: `${prefix}${i}`,
  }));

const page = (items: { id: string }[], nextCursor: string | null) => ({
  products: items,
  nextCursor,
});

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const phones: ProductFeedRequest = {
  anchorCategoryId: 'phones',
  continues: { categoryIds: ['phones'] },
};

describe('useEndlessFeed', () => {
  beforeEach(() => {
    fetchProductFeed.mockReset();
    clearFeedSnapshots();
    session.current = { user: null };
    mockRouter.setCurrentUrl('/category/phones');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing while the request is null', async () => {
    const { result } = renderHook(() => useEndlessFeed(null));
    await act(async () => {
      await result.current.loadMore();
    });
    expect(fetchProductFeed).not.toHaveBeenCalled();
    expect(result.current.products).toEqual([]);
    expect(result.current.done).toBe(false);
  });

  it('fetches page by page with the cursor and appends', async () => {
    fetchProductFeed
      .mockResolvedValueOnce(page(products('a', 20), '1.0'))
      .mockResolvedValueOnce(page(products('b', 5), '2.5'));
    const { result } = renderHook(() => useEndlessFeed(phones));

    await act(async () => {
      await result.current.loadMore();
    });
    expect(fetchProductFeed).toHaveBeenLastCalledWith(
      phones,
      expect.objectContaining({ cursor: null, staffToken: undefined }),
    );
    expect(result.current.products).toHaveLength(20);

    await act(async () => {
      await result.current.loadMore();
    });
    expect(fetchProductFeed).toHaveBeenLastCalledWith(
      phones,
      expect.objectContaining({ cursor: '1.0' }),
    );
    expect(result.current.products.map(({ id }) => id)).toEqual([
      ...products('a', 20).map(({ id }) => id),
      ...products('b', 5).map(({ id }) => id),
    ]);
    expect(result.current.done).toBe(false);
  });

  it('shows a product that moved between pages only once', async () => {
    fetchProductFeed
      .mockResolvedValueOnce(page(products('a', 3), '0.3'))
      .mockResolvedValueOnce(page([{ id: 'a2' }, { id: 'c1' }], '0.5'));
    const { result } = renderHook(() => useEndlessFeed(phones));

    await act(async () => {
      await result.current.loadMore();
    });
    await act(async () => {
      await result.current.loadMore();
    });
    expect(result.current.products.map(({ id }) => id)).toEqual([
      'a0',
      'a1',
      'a2',
      'c1',
    ]);
  });

  it('is done once the API has no next cursor, and stops asking', async () => {
    fetchProductFeed.mockResolvedValueOnce(page(products('a', 4), null));
    const { result } = renderHook(() => useEndlessFeed(phones));

    await act(async () => {
      await result.current.loadMore();
    });
    expect(result.current.done).toBe(true);

    await act(async () => {
      await result.current.loadMore();
    });
    expect(fetchProductFeed).toHaveBeenCalledTimes(1);
  });

  it('marks a failed page and pauses; retry asks again', async () => {
    fetchProductFeed
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(page(products('a', 2), null));
    const { result } = renderHook(() => useEndlessFeed(phones));

    await act(async () => {
      await result.current.loadMore();
    });
    expect(result.current.failed).toBe(true);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.pausedRef.current).toBe(true);

    await act(async () => {
      result.current.retry();
    });
    await waitFor(() => expect(result.current.products).toHaveLength(2));
    expect(result.current.failed).toBe(false);
    expect(result.current.pausedRef.current).toBe(false);
    expect(fetchProductFeed).toHaveBeenLastCalledWith(
      phones,
      expect.objectContaining({ cursor: null }),
    );
  });

  it('drops a page in flight for a request that has since changed', async () => {
    const stale = deferred<ReturnType<typeof page>>();
    fetchProductFeed
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(page(products('new', 2), null));
    const { result, rerender } = renderHook(
      ({ request }) => useEndlessFeed(request),
      { initialProps: { request: phones } },
    );

    let first!: Promise<void>;
    act(() => {
      first = result.current.loadMore();
    });
    expect(result.current.isLoading).toBe(true);

    const laptops: ProductFeedRequest = { anchorCategoryId: 'laptops' };
    rerender({ request: laptops });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.products).toEqual([]);

    await act(async () => {
      stale.resolve(page(products('old', 20), '1.0'));
      await first;
    });
    expect(result.current.products).toEqual([]);

    await act(async () => {
      await result.current.loadMore();
    });
    expect(fetchProductFeed).toHaveBeenLastCalledWith(
      laptops,
      expect.objectContaining({ cursor: null }),
    );
    expect(result.current.products.map(({ id }) => id)).toEqual([
      'new0',
      'new1',
    ]);
  });

  it('starts over when the request goes away and comes back', async () => {
    fetchProductFeed.mockResolvedValue(page(products('a', 2), '0.2'));
    const { result, rerender } = renderHook(
      ({ request }) => useEndlessFeed(request),
      { initialProps: { request: phones as ProductFeedRequest | null } },
    );
    await act(async () => {
      await result.current.loadMore();
    });
    expect(result.current.products).toHaveLength(2);

    rerender({ request: null });
    expect(result.current.products).toEqual([]);
    rerender({ request: { ...phones } });
    expect(result.current.products).toEqual([]);
  });

  it('sends the staff token for admins only', async () => {
    fetchProductFeed.mockResolvedValue(page([], '0.0'));
    session.current = {
      user: { id: 'u1', grade: 'ADMIN' },
      accessToken: 'staff-token',
    };
    const admin = renderHook(() => useEndlessFeed(phones));
    await act(async () => {
      await admin.result.current.loadMore();
    });
    expect(fetchProductFeed).toHaveBeenLastCalledWith(
      phones,
      expect.objectContaining({ staffToken: 'staff-token' }),
    );
    admin.unmount();

    session.current = {
      user: { id: 'u2', grade: 'FREE' },
      accessToken: 'shopper-token',
    };
    const shopper = renderHook(() => useEndlessFeed(phones));
    await act(async () => {
      await shopper.result.current.loadMore();
    });
    expect(fetchProductFeed).toHaveBeenLastCalledWith(
      phones,
      expect.objectContaining({ staffToken: undefined }),
    );
  });

  it('sends the router locale', async () => {
    fetchProductFeed.mockResolvedValue(page([], null));
    mockRouter.locale = 'tk';
    const { result } = renderHook(() => useEndlessFeed(phones));
    await act(async () => {
      await result.current.loadMore();
    });
    expect(fetchProductFeed).toHaveBeenLastCalledWith(
      phones,
      expect.objectContaining({ locale: 'tk' }),
    );
    mockRouter.locale = undefined;
  });

  describe('back navigation', () => {
    const scrollTo = vi.fn();

    beforeEach(() => {
      scrollTo.mockReset();
      vi.stubGlobal('scrollTo', scrollTo);
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      });
      vi.stubGlobal('cancelAnimationFrame', (): void => undefined);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    async function loadAndLeave(restoreScroll: boolean) {
      fetchProductFeed.mockResolvedValueOnce(page(products('a', 20), '1.0'));
      const first = renderHook(() => useEndlessFeed(phones, { restoreScroll }));
      await act(async () => {
        await first.result.current.loadMore();
      });
      Object.defineProperty(window, 'scrollY', {
        configurable: true,
        value: 1234,
      });
      act(() => {
        mockRouter.events.emit('routeChangeStart', '/product/a0');
      });
      first.unmount();
    }

    it('restores the loaded feed and its cursor on remount', async () => {
      await loadAndLeave(false);

      const back = renderHook(() => useEndlessFeed(phones));
      expect(back.result.current.products).toHaveLength(20);
      expect(back.result.current.done).toBe(false);
      expect(scrollTo).not.toHaveBeenCalled();

      fetchProductFeed.mockResolvedValueOnce(page(products('b', 1), null));
      await act(async () => {
        await back.result.current.loadMore();
      });
      expect(fetchProductFeed).toHaveBeenLastCalledWith(
        phones,
        expect.objectContaining({ cursor: '1.0' }),
      );
      expect(back.result.current.products).toHaveLength(21);
    });

    it('puts the scroll position back when asked to', async () => {
      await loadAndLeave(true);
      renderHook(() => useEndlessFeed(phones, { restoreScroll: true }));
      expect(scrollTo).toHaveBeenCalledWith(0, 1234);
    });

    it('does not restore another request’s feed', async () => {
      await loadAndLeave(true);
      const other = renderHook(() =>
        useEndlessFeed(
          { anchorCategoryId: 'laptops' },
          { restoreScroll: true },
        ),
      );
      expect(other.result.current.products).toEqual([]);
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('restores when a mounted page switches back to the request', async () => {
      await loadAndLeave(true);
      const mounted = renderHook(
        ({ request }) => useEndlessFeed(request, { restoreScroll: true }),
        {
          initialProps: {
            request: { anchorCategoryId: 'laptops' } as ProductFeedRequest,
          },
        },
      );
      expect(mounted.result.current.products).toEqual([]);
      mounted.rerender({ request: phones });
      expect(mounted.result.current.products).toHaveLength(20);
      expect(scrollTo).toHaveBeenCalledWith(0, 1234);
    });
  });
});
