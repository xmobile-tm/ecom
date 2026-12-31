import BASE_URL from '@/lib/ApiEndpoints';
import type { ResponseApi } from '@/pages/lib/types';
import { useEffect, useSyncExternalStore } from 'react';

// Shared across consumers: at most one request per app load, none per navigation.
let available: boolean | null = null;
let isLoading = false;
let attempted = false;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Records a count a page already has, so it needn't be asked for. */
export function reportSecondHandCount(n: number) {
  const next = n > 0;
  if (available === next) return;
  available = next;
  listeners.forEach((listener) => listener());
}

/** Forgets the cached answer. Tests only. */
export function resetSecondHandCount() {
  available = null;
  isLoading = false;
  attempted = false;
}

async function loadSecondHandCount() {
  if (available != null || isLoading || attempted) return;
  if (typeof fetch !== 'function') return;
  isLoading = true;
  attempted = true;
  try {
    const res = await fetch(`${BASE_URL}/api/second-hand/count`);
    if (!res.ok) return;
    const body: ResponseApi<{ count: number }> = await res.json();
    if (
      body.success &&
      typeof body.data?.count === 'number' &&
      available == null
    ) {
      reportSecondHandCount(body.data.count);
    }
  } catch (error) {
    console.warn('Failed to check for second-hand listings:', error);
  } finally {
    isLoading = false;
  }
}

/** False until it is known that at least one second-hand listing is visible. */
export function useHasSecondHand(): boolean {
  const value = useSyncExternalStore(
    subscribe,
    () => available === true,
    () => false,
  );

  useEffect(() => {
    // After the commit's effects, so a page reporting its own count goes first.
    queueMicrotask(loadSecondHandCount);
  }, []);

  return value;
}
