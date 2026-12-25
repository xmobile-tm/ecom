// @vitest-environment jsdom

import DollarRateContextProvider, {
  useDollarRateContext,
} from '@/pages/lib/DollarRateContext';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { renderHook, waitFor } from '@testing-library/react';
import { createElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));

const rates = [{ id: 1, currency: 'TMT', name: 'Manat', rate: 19.5 }];
const fetchWithCreds = vi.fn();

const signIn = (accessToken: string | undefined) =>
  vi.mocked(useUserContext).mockReturnValue({ accessToken } as never);

const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(DollarRateContextProvider, null, children);
const renderRates = () => renderHook(() => useDollarRateContext(), { wrapper });

describe('DollarRateContextProvider', () => {
  beforeEach(() => {
    fetchWithCreds
      .mockReset()
      .mockResolvedValue({ success: true, data: rates });
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
  });

  it('asks for nothing until there is a session, then loads the rates', async () => {
    signIn(undefined);
    const { result, rerender } = renderRates();
    expect(fetchWithCreds).not.toHaveBeenCalled();
    expect(result.current.rates).toEqual([]);

    signIn('token');
    rerender();
    await waitFor(() => expect(result.current.rates).toEqual(rates));
    expect(fetchWithCreds).toHaveBeenCalledExactlyOnceWith({
      accessToken: 'token',
      path: '/api/prices/rate',
      method: 'GET',
    });
  });

  it('does not reload when the token is silently renewed', async () => {
    signIn('token');
    const { result, rerender } = renderRates();
    await waitFor(() => expect(result.current.rates).toEqual(rates));

    signIn('renewed-token');
    rerender();
    expect(fetchWithCreds).toHaveBeenCalledTimes(1);
  });

  it('keeps an empty list when the server refuses', async () => {
    signIn('token');
    // withAuth's own refusals carry no `success` field.
    fetchWithCreds.mockResolvedValue({ message: 'Unauthorized' });
    const { result } = renderRates();
    await waitFor(() => expect(fetchWithCreds).toHaveBeenCalled());
    expect(result.current.rates).toEqual([]);
  });
});
