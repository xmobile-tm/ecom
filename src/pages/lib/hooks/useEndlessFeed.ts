import { fetchProductFeed, ProductFeedRequest } from '@/pages/lib/apis';
import { listKey } from '@/pages/lib/listRestoration';
import { ExtendedProduct } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { UserRole } from '@prisma/client';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

interface FeedState {
  products: ExtendedProduct[];
  /** Where the next page starts; null before the first page. */
  cursor: string | null;
  /** The catalog is used up: the end card shows. */
  done: boolean;
}

interface FeedSnapshot extends FeedState {
  scrollY: number;
}

const EMPTY: FeedState = { products: [], cursor: null, done: false };

// Like listRestoration's cache: survives SPA back-nav, resets on reload.
const snapshots = new Map<string, FeedSnapshot>();

/** Test hook: forget every saved feed. */
export const clearFeedSnapshots = () => snapshots.clear();

/**
 * State of the endless "You might also like" feed (issue #533).
 *
 * `request` null holds the feed back (the list it continues hasn't ended).
 * A new request (filters, search, locale) starts the feed over. The loaded
 * feed is saved when the visitor navigates away and comes back on a back-nav
 * to the same page; `restoreScroll` then also puts the scroll position back,
 * for pages that don't restore it themselves.
 */
export function useEndlessFeed(
  request: ProductFeedRequest | null,
  { restoreScroll = false }: { restoreScroll?: boolean } = {},
) {
  const router = useRouter();
  const { user, accessToken } = useUserContext();
  // Staff see products without images in the feed too, as in the listing.
  const staffToken =
    (user?.grade === UserRole.ADMIN || user?.grade === UserRole.SUPERUSER) &&
    accessToken
      ? accessToken
      : undefined;
  const staffTokenRef = useRef(staffToken);
  staffTokenRef.current = staffToken;

  const requestKey = useMemo(
    () =>
      request == null
        ? null
        : JSON.stringify([request, router.locale, staffToken != null]),
    [request, router.locale, staffToken],
  );
  const cacheKey = requestKey == null ? null : `${listKey()}#${requestKey}`;

  const [restored] = useState(() =>
    cacheKey ? snapshots.get(cacheKey) : undefined,
  );
  const [state, setState] = useState<FeedState>(restored ?? EMPTY);
  const [isLoading, setIsLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const pausedRef = useRef(false);
  // Bumped when the request changes, so a page in flight for the old one is
  // dropped instead of appended to the new feed.
  const generationRef = useRef(0);
  const loadingRef = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const activeKeyRef = useRef(requestKey);

  useEffect(() => {
    if (activeKeyRef.current === requestKey) return undefined;
    activeKeyRef.current = requestKey;
    generationRef.current += 1;
    loadingRef.current = false;
    pausedRef.current = false;
    const saved = cacheKey ? snapshots.get(cacheKey) : undefined;
    setState(saved ?? EMPTY);
    setIsLoading(false);
    setFailed(false);
    // A page that stays mounted across navigations (product to product) gets
    // its feed back here rather than at mount.
    if (!restoreScroll || !saved) return undefined;
    const id = requestAnimationFrame(() => window.scrollTo(0, saved.scrollY));
    return () => cancelAnimationFrame(id);
  }, [requestKey, cacheKey, restoreScroll]);

  const loadMore = useCallback(async () => {
    if (request == null || loadingRef.current || stateRef.current.done) return;
    const generation = generationRef.current;
    loadingRef.current = true;
    setIsLoading(true);
    setFailed(false);
    try {
      const page = await fetchProductFeed(request, {
        cursor: stateRef.current.cursor,
        locale: router.locale,
        staffToken: staffTokenRef.current,
      });
      if (generation !== generationRef.current) return;
      setState((prev) => {
        // A product moved between pages while the visitor scrolled (stock or
        // order changed) must still show once.
        const seen = new Set(prev.products.map(({ id }) => id));
        return {
          products: [
            ...prev.products,
            ...page.products.filter(({ id }) => !seen.has(id)),
          ],
          cursor: page.nextCursor,
          done: page.nextCursor == null,
        };
      });
    } catch (error) {
      if (generation !== generationRef.current) return;
      console.error('Failed to load the feed:', error);
      setFailed(true);
      // Wait for the sentinel to leave and come back (or Try again) rather
      // than retry in a tight loop.
      pausedRef.current = true;
    } finally {
      if (generation === generationRef.current) {
        loadingRef.current = false;
        setIsLoading(false);
      }
    }
    // requestKey stands for `request`'s content. `state.cursor` is there to
    // make a new callback per page: useLoadMoreSentinel re-observes on it, so
    // a sentinel still in view after a short page loads the next one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey, router.locale, state.cursor]);

  const retry = useCallback(() => {
    pausedRef.current = false;
    loadMore();
  }, [loadMore]);

  // Saved on leaving: listKey() is still the leaving page's URL here.
  useEffect(() => {
    if (cacheKey == null) return undefined;
    const save = () => {
      snapshots.set(cacheKey, {
        ...stateRef.current,
        scrollY: window.scrollY,
      });
    };
    router.events.on('routeChangeStart', save);
    return () => router.events.off('routeChangeStart', save);
  }, [router, cacheKey]);

  useEffect(() => {
    if (!restoreScroll || !restored) return undefined;
    const id = requestAnimationFrame(() =>
      window.scrollTo(0, restored.scrollY),
    );
    return () => cancelAnimationFrame(id);
  }, [restoreScroll, restored]);

  return {
    products: state.products,
    done: state.done,
    isLoading,
    failed,
    pausedRef,
    loadMore,
    retry,
  };
}
