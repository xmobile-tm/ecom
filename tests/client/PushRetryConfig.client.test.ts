// @vitest-environment jsdom

import PushRetryConfigPage from '@/pages/admin/push-retry-config.page';
import handler from '@/pages/api/push-retry-config.page';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('next/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/pages/components/admin/adminServerSideProps', () => ({
  adminServerSideProps: vi.fn(),
}));

// The API keeps its real role gate; only the token and the database are faked.
vi.mock('@/pages/api/utils/tokenUtils', () => ({ ACCESS_SECRET: 'secret' }));
vi.mock('@/pages/api/utils/authMiddleware', () => ({
  verifyToken: async (token: string) => ({ userId: token }),
  currentGrade: async (userId: string) => userId,
  refreshFromCookie: vi.fn(),
}));
vi.mock('@/lib/dbClient', () => ({
  default: { pushRetryConfig: { upsert: async () => ({ id: 1 }) } },
}));

const config = {
  enabled: true,
  maxRetries: 3,
  baseDelaySec: 30,
  backoffMultiplier: 2,
  maxDelaySec: 3600,
};

const fetchWithCreds = vi.fn();

beforeEach(() => {
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'u1', grade: 'SUPERUSER' },
    accessToken: 'token',
    isLoading: false,
  } as never);
  fetchWithCreds.mockReset().mockResolvedValue({ success: true });
  vi.mocked(useFetchWithCreds).mockReturnValue(fetchWithCreds as never);
});

// Fields in page order: max retries, base delay, multiplier, max delay.
const saveWith = (field: number, value: string) => {
  renderWithProviders(
    createElement(PushRetryConfigPage, { initialConfig: config }),
    { locale: 'en' },
  );
  fireEvent.change(screen.getAllByRole('spinbutton')[field], {
    target: { value },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
};

describe('push retry settings page', () => {
  const retries = 'Max retries must be a whole number from 0 to 10.';
  const base =
    'Base delay must be a whole number of seconds from 1 to 2147483647.';
  const multiplier = 'Backoff multiplier must be 1 or more.';
  const maxDelay =
    'Max delay must be a whole number of seconds from 30 (the base delay) to 2147483647.';

  it.each([
    [0, '', retries],
    [0, '-1', retries],
    [0, '11', retries],
    [0, '2.5', retries],
    [1, '', base],
    [1, '0', base],
    [2, '', multiplier],
    [2, '0.5', multiplier],
    [3, '', maxDelay],
    [3, '29', maxDelay],
  ])('rejects field %i set to "%s"', async (field, value, message) => {
    saveWith(field, value);

    expect(await screen.findByText(message)).toBeTruthy();
    expect(fetchWithCreds).not.toHaveBeenCalled();
  });

  it('saves a typed zero as zero retries', async () => {
    saveWith(0, '0');

    await waitFor(() =>
      expect(fetchWithCreds).toHaveBeenCalledWith(
        expect.objectContaining({ body: { ...config, maxRetries: 0 } }),
      ),
    );
  });
});

describe('GET /api/push-retry-config', () => {
  const get = async (authorization?: string) => {
    const res = {
      setHeader: vi.fn(),
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    await handler(
      { method: 'GET', headers: { authorization } } as never,
      res as never,
    );
    return res.status.mock.calls[0][0];
  };

  it('answers only a superuser', async () => {
    expect(await get()).toBe(401);
    expect(await get('Bearer FREE')).toBe(403);
    expect(await get('Bearer ADMIN')).toBe(403);
    expect(await get('Bearer SUPERUSER')).toBe(200);
  });
});
