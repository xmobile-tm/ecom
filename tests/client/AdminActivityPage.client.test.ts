// @vitest-environment jsdom

import AdminActivityPage from '@/pages/admin/activity/index.page';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const mocks = vi.hoisted(() => {
  const fetchWithCreds = vi.fn();
  return { fetchWithCreds, useFetchWithCreds: () => fetchWithCreds };
});

vi.mock('next/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/pages/lib/fetch', () => ({
  useFetchWithCreds: mocks.useFetchWithCreds,
}));
vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({
    user: { grade: 'SUPERUSER' },
    accessToken: 'token',
    isLoading: false,
  }),
}));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/pages/components/admin/adminServerSideProps', () => ({
  adminServerSideProps: () => vi.fn(),
}));

describe('AdminActivityPage', () => {
  it('drops the old list, without a load error, when From is after To', async () => {
    mocks.fetchWithCreds.mockImplementation(async ({ path }) => ({
      success: true,
      data: path.includes('/feed')
        ? {
            items: [
              {
                id: 'r1',
                userId: 'a1',
                userName: 'Aman',
                entity: 'BRAND',
                action: 'CREATE',
                entityId: 'b1',
                meta: { name: 'Apple' },
                createdAt: '2026-03-01T10:00:00.000Z',
              },
            ],
            nextCursor: null,
          }
        : [],
    }));
    renderWithProviders(createElement(AdminActivityPage));
    await screen.findByText(/Added brand Apple/);

    fireEvent.change(screen.getByLabelText('To'), {
      target: { value: '2026-03-01' },
    });
    fireEvent.change(screen.getByLabelText('From'), {
      target: { value: '2026-03-05' },
    });

    await waitFor(() =>
      expect(screen.queryByText(/Added brand Apple/)).toBeNull(),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      mocks.fetchWithCreds.mock.calls.some(([{ path }]) =>
        path.includes('from=2026-03-05&to=2026-03-01'),
      ),
    ).toBe(false);
  });
});
