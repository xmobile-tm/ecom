// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchWithoutCreds, useFetchWithCreds } from '@/pages/lib/fetch';
import {
  HELPER_REFUSAL_MESSAGE_KEY,
  isHelperRefusal,
  reportHelperRefusal,
  subscribeHelperRefusal,
} from '@/pages/lib/helperRefusal';
import { deleteCategory } from '@/pages/lib/utils';

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({ setAccessToken: vi.fn() }),
}));

const refusal = {
  success: false,
  code: 'HELPER_NEEDS_APPROVAL',
  message: 'Server wording',
};

const respondWith = (body: object) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body))),
  );

describe('helper refusal', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('notifies subscribers and swaps in the translation key', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeHelperRefusal(listener);

    const reported = reportHelperRefusal(refusal);

    expect(reported.message).toBe(HELPER_REFUSAL_MESSAGE_KEY);
    expect(isHelperRefusal(reported)).toBe(true);
    expect(isHelperRefusal(new Error(reported.message))).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    reportHelperRefusal(refusal);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('leaves other responses alone', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeHelperRefusal(listener);
    const other = { success: false, message: 'nameTaken' };

    expect(reportHelperRefusal(other)).toBe(other);
    expect(isHelperRefusal(other)).toBe(false);
    expect(isHelperRefusal(undefined)).toBe(false);
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('is reported by both wrappers and by a raw write call', async () => {
    respondWith(refusal);
    const listener = vi.fn();
    const unsubscribe = subscribeHelperRefusal(listener);
    const { result } = renderHook(() => useFetchWithCreds());

    const responses = [
      await fetchWithoutCreds('/api/colors', 'POST', {}),
      await result.current({
        accessToken: 'token',
        path: '/api/colors',
        method: 'POST',
      }),
      await deleteCategory('id', 'token'),
    ];

    responses.forEach((response) => {
      expect(response.success).toBe(false);
      expect(response.message).toBe(HELPER_REFUSAL_MESSAGE_KEY);
    });
    expect(listener).toHaveBeenCalledTimes(3);
    unsubscribe();
  });
});
