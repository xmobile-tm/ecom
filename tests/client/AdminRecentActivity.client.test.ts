// @vitest-environment jsdom

import RecentActivity from '@/pages/admin/overview/RecentActivity';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));

const fetchMock = vi.fn();

const row = (id: string, userName: string) => ({
  id,
  userId: 'u1',
  userName,
  entity: 'PRODUCT',
  action: 'CREATE',
  entityId: 'p1',
  meta: { name: 'Phone' },
  createdAt: '2026-12-21T09:00:00Z',
});

describe('RecentActivity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'me', grade: 'SUPERUSER' } as never,
      setUser: vi.fn(),
      accessToken: 'token',
      setAccessToken: vi.fn(),
      isLoading: false,
    });
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
  });

  it('lists the latest actions with who did them', async () => {
    fetchMock.mockResolvedValue({
      success: true,
      data: { items: [row('a1', 'Aman'), row('a2', 'Maya')] },
    });
    renderWithProviders(createElement(RecentActivity), { locale: 'en' });
    await waitFor(() =>
      expect(screen.getAllByTestId('overview-activity-row')).toHaveLength(2),
    );
    expect(screen.getByText('Aman')).toBeTruthy();
    expect(screen.getByText('Maya')).toBeTruthy();
    // Reads author - action - when.
    const first = screen.getAllByTestId('overview-activity-row')[0];
    expect(first.children[0].textContent).toBe('Aman');
    expect(first.children[2].textContent).toMatch(/^21\.12\.2026/);
    expect(fetchMock.mock.calls[0][0].path).toBe(
      '/api/admin/activity/feed?limit=6',
    );
    expect(
      screen.getByRole('link', { name: /View all/ }).getAttribute('href'),
    ).toBe('/admin/activity');
  });

  it('says who suggested what on a decision', async () => {
    fetchMock.mockResolvedValue({
      success: true,
      data: {
        items: [
          {
            ...row('a1', 'Aman'),
            action: 'DECLINE',
            meta: {
              name: 'Phone',
              suggestedAction: 'CREATE',
              suggestedBy: 'Dowlet',
            },
          },
        ],
      },
    });
    renderWithProviders(createElement(RecentActivity), { locale: 'en' });
    expect(
      await screen.findByText(
        'declined: Dowlet suggested: Adding product Phone',
      ),
    ).toBeTruthy();
  });

  it('shows an empty message and an error message', async () => {
    fetchMock.mockResolvedValue({ success: true, data: { items: [] } });
    const { unmount } = renderWithProviders(createElement(RecentActivity), {
      locale: 'en',
    });
    await screen.findByText('No recent activity');
    unmount();

    fetchMock.mockResolvedValue({ success: false });
    renderWithProviders(createElement(RecentActivity), { locale: 'en' });
    await screen.findByText('Could not load the overview');
  });
});
