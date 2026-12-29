// @vitest-environment jsdom

import { AUTH_REFRESH_COOKIE_NAME } from '@/pages/lib/constants';
import { clearSessionOnDevice } from '@/pages/lib/signOut';
import UserContextProvider, { useUserContext } from '@/pages/lib/UserContext';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/pages/lib/hooks/useWebViewSync', () => ({
  useWebViewSync: vi.fn(),
}));

describe('UserContext', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.cookie = `${AUTH_REFRESH_COOKIE_NAME}=; Max-Age=0; Path=/`;
  });

  const signedIn = async () => {
    document.cookie = `${AUTH_REFRESH_COOKIE_NAME}=refresh; Path=/`;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        json: async () => ({
          success: true,
          data: { accessToken: 'token', user: { id: 'u1' } },
        }),
      }),
    );
    const view = renderHook(() => useUserContext(), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(UserContextProvider, null, children),
    });
    await waitFor(() => expect(view.result.current.user).toBeDefined());
    return view;
  };

  // jsdom has one window, so the event another tab would get is sent by hand.
  const fromOtherTab = (key: string) =>
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key }));
    });

  it('drops the session when another tab signs out', async () => {
    const { result } = await signedIn();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    await clearSessionOnDevice();
    const [key] = setItem.mock.calls[setItem.mock.calls.length - 1];
    setItem.mockRestore();

    fromOtherTab(key);

    expect(result.current.user).toBeUndefined();
    expect(result.current.accessToken).toBeUndefined();
  });

  it('keeps the session on unrelated storage changes', async () => {
    const { result } = await signedIn();
    fromOtherTab('something-else');
    // Signed back in by the time the sign-out event arrives.
    fromOtherTab('signedOutAt');
    expect(result.current.user).toEqual({ id: 'u1' });
  });

  it('exposes the favorite ids that came with the session', async () => {
    document.cookie = `${AUTH_REFRESH_COOKIE_NAME}=refresh; Path=/`;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        json: async () => ({
          success: true,
          data: {
            accessToken: 'token',
            user: { id: 'u1' },
            cartCount: 0,
            favoriteProductIds: ['p1'],
          },
        }),
      }),
    );

    const { result } = renderHook(() => useUserContext(), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(UserContextProvider, null, children),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.initialFavoriteIds).toEqual(['p1']);
  });
});
