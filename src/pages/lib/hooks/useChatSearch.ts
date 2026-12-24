import BASE_URL from '@/lib/ApiEndpoints';
import type { ChatSession, ResponseApi } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { useEffect, useRef, useState } from 'react';

const SEARCH_DEBOUNCE_MS = 350;
const MIN_QUERY_LENGTH = 2;

export interface UseChatSearchResult {
  active: boolean;
  loading: boolean;
  sessions: ChatSession[];
}

export function useChatSearch(query: string): UseChatSearchResult {
  const { accessToken } = useUserContext();
  const accessTokenRef = useRef(accessToken);
  accessTokenRef.current = accessToken;

  const trimmed = query.trim();
  const active = trimmed.length >= MIN_QUERY_LENGTH;

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [settledQuery, setSettledQuery] = useState('');
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    seqRef.current += 1;
    const seq = seqRef.current;

    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }

    if (!active) {
      setSessions([]);
      setSettledQuery('');
      return undefined;
    }

    const timer = setTimeout(async () => {
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const token = accessTokenRef.current;
        const res = await fetch(
          `${BASE_URL}/api/chat/session?q=${encodeURIComponent(trimmed)}`,
          {
            method: 'GET',
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
            signal: controller.signal,
          },
        );
        if (seq !== seqRef.current) return;
        if (res.ok === false) {
          setSessions([]);
          setSettledQuery(trimmed);
          return;
        }
        const body: ResponseApi<{ sessions: ChatSession[] }> = await res.json();
        if (seq !== seqRef.current) return;
        if (body?.success && Array.isArray(body.data?.sessions)) {
          setSessions(body.data.sessions);
        } else {
          setSessions([]);
        }
        setSettledQuery(trimmed);
      } catch {
        if (seq !== seqRef.current) return;
        setSessions([]);
        setSettledQuery(trimmed);
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
      seqRef.current += 1;
    };
  }, [active, trimmed]);

  return {
    active,
    loading: active && settledQuery !== trimmed,
    sessions: active ? sessions : [],
  };
}
