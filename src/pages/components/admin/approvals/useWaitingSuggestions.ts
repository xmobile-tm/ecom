import { canViewAdminPanel } from '@/lib/roles';
import type {
  ApprovalCard,
  ApprovalItemList,
  ApprovalKind,
} from '@/lib/suggestions/apiTypes';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { subscribeHelperRefusal } from '@/pages/lib/helperRefusal';
import { useUserContext } from '@/pages/lib/UserContext';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * One id, several, or `'all'` of that kind (list screens: categories, brands,
 * prices). Without an id nothing is asked.
 */
export type WaitingIds =
  | string
  | ReadonlyArray<string | null | undefined>
  | null
  | undefined;

export type WaitingSuggestionsQuery = {
  itemType: ApprovalKind;
  ids: WaitingIds;
  /** Change it to ask again, e.g. count up after an Admin's own save. */
  refreshKey?: string | number;
};

/** A Helper's save changed what is waiting. */
const CHANGED_KEYS = ['helperSentForApproval', 'helperNothingChanged'];

/** One save may be several requests; they are answered by one reload. */
const RELOAD_DELAY_MS = 400;

const NO_CARDS: ApprovalCard[] = [];

function pathOf(itemType: ApprovalKind, ids: WaitingIds): string | null {
  const base = `/api/approvals/item?itemType=${itemType}`;
  if (ids === 'all') return base;
  const list = (typeof ids === 'string' ? [ids] : ids ?? []).filter(
    (id): id is string => !!id,
  );
  if (list.length === 0) return null;
  // Sorted, so that the same ids in another order are not asked again.
  const unique = [...new Set(list)].sort();
  return `${base}&id=${unique.map(encodeURIComponent).join(',')}`;
}

/**
 * The waiting suggestions of the things on one edit screen: everyone's for an
 * Admin, their own for a Helper, nothing for anyone else. Call it once per
 * screen and share the result between `<WaitingSuggestionsView>`s. A failed
 * load is silent: the screen works without it.
 */
export default function useWaitingSuggestions({
  itemType,
  ids,
  refreshKey,
}: WaitingSuggestionsQuery) {
  const { user, accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const path =
    accessToken && canViewAdminPanel(user?.grade)
      ? pathOf(itemType, ids)
      : null;
  // Another account must not be shown what the one before it saw.
  const key = path && `${user?.id}|${path}`;
  const [state, setState] = useState<{
    key: string;
    cards: ApprovalCard[];
    total: number;
  }>();

  // A refreshed token must not ask again.
  const latest = useRef({ path, key, accessToken, fetchWithCreds });
  latest.current = { path, key, accessToken, fetchWithCreds };
  const generation = useRef(0);
  // The key whose last request did not come back with cards.
  const [failedKey, setFailedKey] = useState<string>();

  const reload = useCallback(async () => {
    const asked = latest.current;
    if (!asked.path || !asked.key) return;
    generation.current += 1;
    const mine = generation.current;
    setFailedKey(undefined);
    try {
      const res = await asked.fetchWithCreds<ApprovalItemList>({
        accessToken: asked.accessToken!,
        path: asked.path,
        method: 'GET',
      });
      if (mine !== generation.current) return;
      if (!res.success || !res.data) {
        setFailedKey(asked.key);
        return;
      }
      const { items, total } = res.data;
      setState({ key: asked.key, cards: items, total });
    } catch {
      // What was shown before, if anything, stays.
      if (mine === generation.current) setFailedKey(asked.key);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [key, refreshKey, reload]);

  const asking = !!key;
  useEffect(() => {
    if (!asking) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeHelperRefusal((notice) => {
      if (!CHANGED_KEYS.includes(notice.key)) return;
      clearTimeout(timer);
      timer = setTimeout(reload, RELOAD_DELAY_MS);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [asking, reload]);

  const removeCard = useCallback(
    (id: string) =>
      setState((prev) => {
        if (!prev?.cards.some((card) => card.id === id)) return prev;
        return {
          ...prev,
          cards: prev.cards.filter((card) => card.id !== id),
          total: prev.total - 1,
        };
      }),
    [],
  );

  const current = state && state.key === key ? state : undefined;
  return {
    cards: current?.cards ?? NO_CARDS,
    /** All waiting ones; `cards` holds at most 100 of them. */
    total: current?.total ?? 0,
    /** True once the cards of these things have arrived. */
    loaded: !!current,
    /** The last request brought nothing; `reload` asks again. */
    failed: !!key && failedKey === key,
    reload,
    removeCard,
  };
}

export type WaitingSuggestions = ReturnType<typeof useWaitingSuggestions>;
