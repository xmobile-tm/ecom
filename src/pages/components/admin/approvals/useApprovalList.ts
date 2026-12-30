import type {
  ApprovalAuthor,
  ApprovalCard,
  ApprovalCounts,
  ApprovalKind,
  ApprovalList,
  ApprovalTab,
} from '@/lib/suggestions/apiTypes';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useCallback, useEffect, useRef, useState } from 'react';

export type ApprovalQuery = {
  tab: ApprovalTab;
  /** '' means all. */
  kind: ApprovalKind | '';
  author: string;
};

type ListState = {
  /** The query the cards belong to. */
  key: string;
  status: 'loading' | 'error' | 'ready';
  cards: ApprovalCard[];
  nextCursor: string | null;
  more: 'idle' | 'loading' | 'error';
};

const keyOf = ({ tab, kind, author }: ApprovalQuery) =>
  `${tab}|${kind}|${author}`;

const pathOf = ({ tab, kind, author }: ApprovalQuery, cursor?: string) => {
  const params = new URLSearchParams({ tab });
  if (kind) params.set('kind', kind);
  if (author) params.set('author', author);
  if (cursor) params.set('cursor', cursor);
  return `/api/approvals?${params.toString()}`;
};

const EMPTY: Pick<ListState, 'cards' | 'nextCursor' | 'more'> = {
  cards: [],
  nextCursor: null,
  more: 'idle',
};

/** A new thing gets its real id on approval; its card stays where it was. */
const inPlace = (
  old: ApprovalCard,
  card: ApprovalCard | null,
): ApprovalCard | ApprovalCard[] => (card ? { ...card, group: old.group } : []);

/**
 * The cards of one tab and filter, 20 at a time. An answer to a query that is
 * no longer on the screen is dropped.
 */
export default function useApprovalList(
  query: ApprovalQuery,
  accessToken: string | null | undefined,
) {
  const fetchWithCreds = useFetchWithCreds();
  const key = keyOf(query);
  const [state, setState] = useState<ListState>({
    ...EMPTY,
    key,
    status: 'loading',
  });
  const [counts, setCounts] = useState<ApprovalCounts>();
  const [authors, setAuthors] = useState<ApprovalAuthor[]>([]);

  // Refs: a refreshed token must not load the list again, and a late `reload`
  // must ask for what is on the screen then.
  const latest = useRef({ query, accessToken, fetchWithCreds });
  latest.current = { query, accessToken, fetchWithCreds };
  const generation = useRef(0);
  const moreFor = useRef(0);
  const countsAsked = useRef(0);

  const get = useCallback(<T>(path: string) => {
    const { accessToken: token, fetchWithCreds: send } = latest.current;
    return send<T>({ accessToken: token!, path, method: 'GET' });
  }, []);

  const reload = useCallback(async () => {
    if (!latest.current.accessToken) return;
    generation.current += 1;
    const mine = generation.current;
    const asked = latest.current.query;
    const base = { ...EMPTY, key: keyOf(asked) };
    setState({ ...base, status: 'loading' });
    try {
      const res = await get<ApprovalList>(pathOf(asked));
      if (mine !== generation.current) return;
      if (!res.success || !res.data) {
        setState({ ...base, status: 'error' });
        return;
      }
      const { items, nextCursor } = res.data;
      setState({ ...base, status: 'ready', cards: items, nextCursor });
      if (res.data.counts) {
        countsAsked.current += 1;
        setCounts(res.data.counts);
      }
      if (res.data.authors) setAuthors(res.data.authors);
    } catch {
      if (mine === generation.current) setState({ ...base, status: 'error' });
    }
  }, [get]);

  const hasToken = !!accessToken;
  useEffect(() => {
    if (hasToken) reload();
  }, [key, hasToken, reload]);

  const loadMore = async () => {
    const mine = generation.current;
    const { nextCursor } = state;
    if (!nextCursor || state.key !== key || moreFor.current === mine) return;
    moreFor.current = mine;
    setState((prev) => ({ ...prev, more: 'loading' }));
    let data: ApprovalList | undefined;
    try {
      const res = await get<ApprovalList>(pathOf(query, nextCursor));
      if (res.success) data = res.data;
    } catch {
      // Shown below as a failed page.
    }
    if (mine !== generation.current) return;
    moreFor.current = 0;
    setState((prev) => {
      if (!data) return { ...prev, more: 'error' };
      const seen = new Set(prev.cards.map((card) => card.id));
      return {
        ...prev,
        more: 'idle',
        nextCursor: data.nextCursor,
        cards: [...prev.cards, ...data.items.filter((c) => !seen.has(c.id))],
      };
    });
  };

  const updateCard = useCallback(
    (id: string, change: (card: ApprovalCard) => ApprovalCard | null) =>
      setState((prev) => ({
        ...prev,
        cards: prev.cards.flatMap((card) =>
          card.id === id ? inPlace(card, change(card)) : card,
        ),
      })),
    [],
  );

  const refreshCounts = useCallback(async () => {
    countsAsked.current += 1;
    const mine = countsAsked.current;
    try {
      const res = await get<ApprovalCounts>('/api/approvals/counts');
      if (mine === countsAsked.current && res.success && res.data) {
        setCounts(res.data);
      }
    } catch {
      // The old numbers stay until the next load.
    }
  }, [get]);

  const current =
    state.key === key
      ? state
      : { ...state, ...EMPTY, status: 'loading' as const };

  return {
    ...current,
    counts,
    authors,
    reload,
    loadMore,
    updateCard,
    refreshCounts,
  };
}

export type ApprovalListHook = ReturnType<typeof useApprovalList>;
