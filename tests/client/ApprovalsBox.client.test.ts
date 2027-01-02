// @vitest-environment jsdom

import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';
import AdminOverviewPage from '@/pages/admin/index.page';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const badges = vi.hoisted(() => ({ approvals: 0 }));

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('next/router', () => ({ useRouter: () => ({ locale: 'en' }) }));
vi.mock('next/dynamic', () => ({ default: () => (): null => null }));
vi.mock('@/pages/admin/overview/RecentActivity', () => ({
  default: (): null => null,
}));
// Like the real layout: the counts exist only for what is rendered inside it.
vi.mock('@/pages/components/admin/AdminLayout', async () => {
  const { createElement: h } = await import('react');
  const { AdminBadgesContext } = await import(
    '@/pages/components/admin/AdminBadgesContext'
  );
  return {
    default: ({ children }: { children: ReactNode }) =>
      h(
        AdminBadgesContext.Provider,
        {
          value: {
            orders: 0,
            chat: 0,
            prices: 0,
            approvals: badges.approvals,
          },
        },
        children,
      ),
  };
});

const fetchMock = vi.fn();

const renderAs = (
  grade: string,
  approvals: number,
  locale = 'en',
  messages: typeof en | typeof ru = en,
) => {
  badges.approvals = approvals;
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'u', grade },
    accessToken: 'token',
  } as never);
  return renderWithProviders(createElement(AdminOverviewPage), {
    locale,
    messages,
  });
};

const box = () => screen.queryByTestId('overview-approvals');

describe('Overview approvals box', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
    fetchMock.mockResolvedValue({ success: false });
  });

  it.each(['ADMIN', 'SUPERUSER'])(
    'links %s to Approvals even when the overview request fails',
    async (grade) => {
      renderAs(grade, 7);
      await waitFor(() =>
        expect(screen.getByText('Could not load the overview')).toBeTruthy(),
      );
      expect(box()?.getAttribute('href')).toBe('/admin/approvals');
      expect(screen.getByText('7 changes waiting')).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it('is hidden when nothing waits', () => {
    renderAs('ADMIN', 0);
    expect(box()).toBeNull();
  });

  it('is never shown to a Helper', () => {
    renderAs('HELPER', 7);
    expect(box()).toBeNull();
  });

  it.each([
    [1, '1 изменение ждёт согласования'],
    [3, '3 изменения ждут согласования'],
    [5, '5 изменений ждут согласования'],
    [21, '21 изменение ждёт согласования'],
  ])('uses the right Russian form for %i', (count, text) => {
    renderAs('ADMIN', count, 'ru', ru);
    expect(screen.getByText(text)).toBeTruthy();
  });
});
