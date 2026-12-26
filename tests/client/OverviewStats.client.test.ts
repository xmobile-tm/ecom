// @vitest-environment jsdom

import type { AnalyticsWidgetResult } from '@/lib/analytics/metrics/types';
import OverviewStats from '@/pages/admin/overview/OverviewStats';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, waitFor } from '@testing-library/react';
import mockRouter from 'next-router-mock';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));

const fetchMock = vi.fn();

const answerWith = (value: number | null) =>
  fetchMock.mockImplementation(async ({ path }: { path: string }) => {
    const ids = new URLSearchParams(path.split('?')[1]).get('widgets') ?? '';
    return {
      success: true,
      data: {
        telekomBalance: 150,
        userCount: 10,
        widgets: ids
          .split(',')
          .filter((id) => id.startsWith('kpi_'))
          .map(
            (id): AnalyticsWidgetResult => ({
              id,
              kind: 'kpi',
              unit: 'count',
              labelKey: id,
              data: { kind: 'kpi', value, previous: null },
            }),
          ),
      },
    };
  });

const text = (stat: string) =>
  // The tile's title, then its value.
  screen.getByTestId(`overview-stat-${stat}`).lastElementChild?.textContent;

describe('OverviewStats', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRouter.locale = 'en';
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'me', grade: 'SUPERUSER' },
      accessToken: 'token',
    } as never);
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
  });

  const renderStats = async () => {
    renderWithProviders(createElement(OverviewStats, { today: '2026-11-28' }), {
      locale: 'en',
    });
    await waitFor(() => expect(text('telekom')).toBe('150.00 TMT'));
  };

  it.each([
    ['numbers', 1200, ['1,200', '1,200.00 TMT', '1,200']],
    ['a real 0', 0, ['0', '0.00 TMT', '0']],
    ['a dash for null, never 0', null, ['—', '—', '—']],
  ])('shows %s', async (_name, value, expected) => {
    answerWith(value);
    await renderStats();
    expect(['visitors', 'revenue', 'completed'].map(text)).toEqual(expected);
  });
});
