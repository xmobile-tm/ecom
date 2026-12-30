import BASE_URL from '@/lib/ApiEndpoints';
import type { ChatSession, ResponseApi } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseClosedChatsResult {
  sessions: ChatSession[];
  loading: boolean;
  hasMore: boolean;
  loadMore: () => void;
}

function appendUnique(
  prev: ChatSession[],
  incoming: ChatSession[],
): ChatSession[] {
  const seen = new Set(prev.map((s) => s.id));
  const next = [...prev];
  incoming.forEach((session) => {
    if (!seen.has(session.id)) {
      seen.add(session.id);
      next.push(session);
    }
  });
  return next;
}

export function useClosedChats(enabled: boolean): UseClosedChatsResult {
  const { accessToken } = useUserContext();
  const accessTokenRef = useRef(accessToken);
  accessTokenRef.current = accessToken;

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const seqRef = useRef(0);
  const inFlightRef = useRef(false);
  const nextCursorRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const fetchPage = useCallback(async (cursor: string | null) => {
    if (!enabledRef.current || inFlightRef.current) return;
    inFlightRef.current = true;
    setLoading(true);

    const controller = new AbortController();
    abortRef.current = controller;
    const seq = seqRef.current;

    const query = cursor
      ? `status=CLOSED&cursor=${encodeURIComponent(cursor)}`
      : 'status=CLOSED';

    try {
      const token = accessTokenRef.current;
      const res = await fetch(`${BASE_URL}/api/chat/session?${query}`, {
        method: 'GET',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: controller.signal,
      });
      if (seq !== seqRef.current) return;
      if (res.ok === false) {
        nextCursorRef.current = null;
        setHasMore(false);
        return;
      }
      const body: ResponseApi<{
        sessions: ChatSession[];
        nextCursor: string | null;
      }> = await res.json();
      if (seq !== seqRef.current) return;

      if (body?.success && Array.isArray(body.data?.sessions)) {
        const incoming = body.data.sessions;
        setSessions((prev) =>
          cursor ? appendUnique(prev, incoming) : appendUnique([], incoming),
        );
        const nextCursor = body.data.nextCursor ?? null;
        nextCursorRef.current = nextCursor;
        setHasMore(Boolean(nextCursor));
      } else {
        nextCursorRef.current = null;
        setHasMore(false);
      }
    } catch {
      if (seq !== seqRef.current) return;
      nextCursorRef.current = null;
      setHasMore(false);
    } finally {
      if (seq === seqRef.current) {
        inFlightRef.current = false;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    seqRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    inFlightRef.current = false;
    nextCursorRef.current = null;
    setSessions([]);
    setHasMore(false);

    if (!enabled) {
      setLoading(false);
      return undefined;
    }

    fetchPage(null);

    return () => {
      seqRef.current += 1;
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
      inFlightRef.current = false;
    };
  }, [enabled, fetchPage]);

  const loadMore = useCallback(() => {
    if (!enabledRef.current || inFlightRef.current || !nextCursorRef.current) {
      return;
    }
    fetchPage(nextCursorRef.current);
  }, [fetchPage]);

  return { sessions, loading, hasMore, loadMore };
}
