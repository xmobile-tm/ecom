// @vitest-environment jsdom

import type {
  AnalyticsResponse,
  AnalyticsWidgetResult,
} from '@/lib/analytics/metrics/types';
import AnalyticsDashboard from '@/pages/admin/analytics/AnalyticsDashboard';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import {
  act,
  cleanup,
  fireEvent,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import mockRouter from 'next-router-mock';
import { createElement } from 'react';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  msUntilAshgabatMidnight,
  useAshgabatToday,
} from '@/pages/admin/analytics/useAshgabatToday';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));

// jsdom can't lay out SVG charts; the stub exposes what the chart was given.
vi.mock('@mui/x-charts/LineChart', async () => {
  const { createElement: h } = await import('react');
  return {
    LineChart: (props: {
      xAxis: {
        data: string[];
        valueFormatter: (
          value: string,
          context: { location: string },
        ) => string;
      }[];
      yAxis: { valueFormatter: (value: number) => string }[];
      series: { label: string; data: number[] }[];
      margin?: { right?: number };
    }) =>
      h('div', {
        'data-testid': 'line-chart',
        'data-margin-right': String(props.margin?.right ?? ''),
        'data-y-label': props.yAxis[0].valueFormatter(1200),
        'data-x': JSON.stringify(props.xAxis[0].data),
        'data-x-labels': JSON.stringify(
          props.xAxis[0].data.map((x) =>
            props.xAxis[0].valueFormatter(x, { location: 'tick' }),
          ),
        ),
        'data-tooltips': JSON.stringify(
          props.xAxis[0].data.map((x) =>
            props.xAxis[0].valueFormatter(x, { location: 'tooltip' }),
          ),
        ),
        'data-series': JSON.stringify(
          props.series.map((s) => ({ label: s.label, data: s.data })),
        ),
      }),
  };
});

const TODAY = '2026-11-28';
const fetchMock = vi.fn();

const widget = (
  id: string,
  kind: AnalyticsWidgetResult['kind'],
  unit: AnalyticsWidgetResult['unit'],
  labelKey: string,
  data: AnalyticsWidgetResult['data'],
): AnalyticsWidgetResult => ({ id, kind, unit, labelKey, data });

const staffWidgets = (): AnalyticsWidgetResult[] => [
  widget('kpi_visitors', 'kpi', 'count', 'analyticsVisitors', {
    kind: 'kpi',
    value: 1250,
    previous: 1000,
  }),
  widget('kpi_sessions', 'kpi', 'count', 'analyticsSessions', {
    kind: 'kpi',
    value: 50,
    previous: 100,
  }),
  widget('kpi_pageviews', 'kpi', 'count', 'analyticsPageviews', {
    kind: 'kpi',
    value: 7,
    previous: null,
  }),
  widget('kpi_orders_placed', 'kpi', 'count', 'analyticsOrdersPlaced', {
    kind: 'kpi',
    value: 3,
    previous: 0,
  }),
  widget('kpi_conversion', 'kpi', 'percent', 'analyticsConversionRate', {
    kind: 'kpi',
    value: 2.5,
    previous: 2,
  }),
  widget('traffic', 'timeseries', 'count', 'analyticsTraffic', {
    kind: 'timeseries',
    series: [
      {
        key: 'visitors',
        labelKey: 'analyticsVisitors',
        points: [
          { period: '2026-11-27', value: 5 },
          { period: '2026-11-26', value: 4 },
        ],
      },
      {
        key: 'pageviews_app',
        labelKey: 'analyticsPageviewsApp',
        points: [{ period: '2026-11-28', value: 9 }],
      },
    ],
  }),
  widget('funnel', 'funnel', 'count', 'analyticsFunnel', {
    kind: 'funnel',
    steps: [
      {
        key: 'product_view',
        labelKey: 'analyticsFunnelProductView',
        value: 200,
      },
      { key: 'cart_add', labelKey: 'analyticsFunnelCartAdd', value: 100 },
      {
        key: 'order_placed',
        labelKey: 'analyticsFunnelOrderPlaced',
        value: 25,
      },
      {
        key: 'order_completed',
        labelKey: 'analyticsFunnelOrderCompleted',
        value: 0,
      },
    ],
  }),
  widget('top_products', 'topN', 'count', 'analyticsTopProducts', {
    kind: 'topN',
    rows: [
      {
        key: 'p1',
        label: 'iPhone 16',
        value: 40,
        imageUrl: '/media/p1.webp',
        href: '/product/iphone-16',
      },
      { key: 'p2', label: 'Old phone', value: 10 },
    ],
  }),
  widget('top_searches', 'topN', 'count', 'analyticsTopSearches', {
    kind: 'topN',
    rows: [{ key: 'ru', label: 'ru', value: 3 }],
  }),
  widget(
    'zero_result_searches',
    'topN',
    'count',
    'analyticsZeroResultSearches',
    {
      kind: 'topN',
      rows: [],
    },
  ),
  widget('by_platform', 'breakdown', 'count', 'analyticsByPlatform', {
    kind: 'breakdown',
    rows: [
      { key: 'WEB', visitors: 1447, sessions: 1789, pageviews: 15485 },
      { key: 'APP', visitors: 119, sessions: 289, pageviews: 7744 },
    ],
  }),
  widget('by_locale', 'breakdown', 'count', 'analyticsByLocale', {
    kind: 'breakdown',
    rows: [{ key: 'tk', visitors: 5, sessions: 6, pageviews: 30 }],
  }),
  widget('by_device', 'breakdown', 'count', 'analyticsByDevice', {
    kind: 'breakdown',
    rows: [
      { key: 'mobile', visitors: 8, sessions: 9, pageviews: 40 },
      { key: 'unknown', visitors: 1, sessions: 1, pageviews: 1 },
    ],
  }),
];

const superuserWidgets = (): AnalyticsWidgetResult[] => [
  ...staffWidgets().slice(0, 5),
  widget('kpi_revenue', 'kpi', 'tmt', 'analyticsRevenue', {
    kind: 'kpi',
    value: 84500,
    previous: 80000,
  }),
  widget('kpi_aov', 'kpi', 'tmt', 'analyticsAverageOrderValue', {
    kind: 'kpi',
    value: 1234.6,
    previous: null,
  }),
  widget('revenue', 'timeseries', 'tmt', 'analyticsRevenueOverTime', {
    kind: 'timeseries',
    series: [
      {
        key: 'revenue',
        labelKey: 'analyticsRevenue',
        points: [{ period: '2026-11-01', value: 84500 }],
      },
    ],
  }),
];

const timing = (keys: string[]): AnalyticsWidgetResult['data'] => ({
  kind: 'timing',
  rows: keys.map((key, index) => ({
    key,
    loads: 120 - index,
    ttfb: 300,
    fcp: 2000 - index * 500,
    lcp: 2600,
    nav: null,
  })),
});

const speedWidgets = (): AnalyticsWidgetResult[] => [
  widget('kpi_load_lcp', 'kpi', 'ms', 'analyticsLoadLcp', {
    kind: 'kpi',
    value: 2640,
    previous: 3300,
  }),
  widget('kpi_app_start', 'kpi', 'ms', 'analyticsAppStart', {
    kind: 'kpi',
    value: null,
    previous: null,
  }),
  widget('load_times', 'timeseries', 'ms', 'analyticsLoadTimes', {
    kind: 'timeseries',
    series: [
      {
        key: 'loadLcp',
        labelKey: 'analyticsLoadLcp',
        points: [
          { period: '2026-11-26', value: 2400 },
          { period: '2026-11-27', value: null },
          { period: '2026-11-28', value: 2640 },
        ],
      },
    ],
  }),
  widget(
    'load_by_page',
    'timing',
    'ms',
    'analyticsLoadByPage',
    timing(['product', 'home']),
  ),
  widget(
    'load_by_platform',
    'timing',
    'ms',
    'analyticsLoadByPlatform',
    timing(['APP', 'WEB']),
  ),
  widget(
    'load_by_device',
    'timing',
    'ms',
    'analyticsLoadByDevice',
    timing(['mobile', 'desktop']),
  ),
  widget(
    'load_by_site',
    'timing',
    'ms',
    'analyticsLoadBySite',
    timing(['relay', 'main']),
  ),
];

const response = (
  widgets: AnalyticsWidgetResult[],
  extra: Partial<AnalyticsResponse> = {},
): AnalyticsResponse => ({
  from: '2026-10-30',
  to: TODAY,
  granularity: 'day',
  widgets,
  userCount: 4321,
  telekomBalance: 150,
  ...extra,
});

const ok = (data: AnalyticsResponse) => ({ success: true, data });

const renderDashboard = () =>
  renderWithProviders(
    createElement(
      SWRConfig,
      { value: { provider: () => new Map(), dedupingInterval: 0 } },
      createElement(AnalyticsDashboard, { today: TODAY }),
    ),
    { locale: 'en' },
  );

const requestedPaths = () =>
  fetchMock.mock.calls.map(([args]) => args.path as string);

const lastQuery = () =>
  new URLSearchParams(requestedPaths().at(-1)?.split('?')[1]);

const card = (name: string) => screen.getByRole('region', { name });

describe('AnalyticsDashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRouter.locale = 'en';
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'me', grade: 'ADMIN' } as never,
      setUser: vi.fn(),
      accessToken: 'token',
      setAccessToken: vi.fn(),
      isLoading: false,
    });
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
    fetchMock.mockResolvedValue(ok(response(staffWidgets())));
  });

  it('loads everything in one request for the last 30 days by day', async () => {
    renderDashboard();
    await screen.findByText('1,250');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith({
      accessToken: 'token',
      method: 'GET',
      path: '/api/admin/analytics?from=2026-10-30&to=2026-11-28&granularity=day&locale=en',
    });
    expect(screen.getByTestId('analytics-range').textContent).toBe(
      '30.10.2026 – 28.11.2026',
    );
  });

  it("doesn't request anything without an access token", () => {
    vi.mocked(useUserContext).mockReturnValue({
      user: undefined,
      setUser: vi.fn(),
      accessToken: undefined,
      setAccessToken: vi.fn(),
      isLoading: true,
    });
    renderDashboard();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows skeletons until the response arrives', async () => {
    let resolve: (value: unknown) => void = () => {};
    fetchMock.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    renderDashboard();
    expect(screen.getAllByTestId('analytics-skeleton').length).toBeGreaterThan(
      0,
    );
    resolve(ok(response(staffWidgets())));
    await screen.findByText('1,250');
    expect(screen.queryByTestId('analytics-skeleton')).toBeNull();
  });

  describe('KPI cards', () => {
    it('formats values by unit and shows the change vs the previous period', async () => {
      renderDashboard();
      await screen.findByText('1,250');

      const visitors = card('Visitors');
      expect(within(visitors).getByText('1,250')).toBeTruthy();
      const up = within(visitors).getByTestId('kpi-delta');
      expect(up.dataset.direction).toBe('up');
      expect(up.textContent).toBe('▲ +25% vs previous period');
      // The arrow is hidden from screen readers, which get a sentence.
      expect(up.getAttribute('aria-hidden')).toBe('true');
      expect(within(visitors).getByTestId('kpi-delta-label').textContent).toBe(
        'Up 25% vs previous period',
      );
      expect(
        within(card('Visits')).getByTestId('kpi-delta-label').textContent,
      ).toBe('Down 50% vs previous period');
      expect(
        within(card('Conversion rate')).getByTestId('kpi-delta-label')
          .textContent,
      ).toBe('Up 0.5 pp vs previous period');

      const sessions = within(card('Visits')).getByTestId('kpi-delta');
      expect(sessions.dataset.direction).toBe('down');
      expect(sessions.textContent).toContain('−50%');

      expect(within(card('Page views')).queryByTestId('kpi-delta')).toBeNull();

      // Against 0 a ratio means nothing: show the absolute change.
      expect(
        within(card('Orders placed')).getByTestId('kpi-delta').textContent,
      ).toContain('+3');

      const conversion = card('Conversion rate');
      expect(within(conversion).getByText('2.5%')).toBeTruthy();
      expect(within(conversion).getByTestId('kpi-delta').textContent).toContain(
        '+0.5 pp',
      );
    });

    it('shows no change at all when the previous period is unknown', async () => {
      // e.g. a 90-day range whose previous period is past the raw window, so
      // only an upper bound exists for it and the API sends previous: null.
      const unknown = new Set([
        'kpi_visitors',
        'kpi_sessions',
        'kpi_conversion',
      ]);
      fetchMock.mockResolvedValue(
        ok(
          response(
            staffWidgets().map((w) =>
              unknown.has(w.id) && w.data?.kind === 'kpi'
                ? { ...w, data: { ...w.data, previous: null } }
                : w,
            ),
          ),
        ),
      );
      renderDashboard();
      await screen.findByText('1,250');

      ['Visitors', 'Visits', 'Conversion rate'].forEach((name) => {
        const kpi = card(name);
        expect(within(kpi).queryByTestId('kpi-delta')).toBeNull();
        expect(within(kpi).queryByTestId('kpi-delta-label')).toBeNull();
        expect(within(kpi).queryByText(/previous period/)).toBeNull();
        expect(
          within(kpi).queryByText('Could not load this block.'),
        ).toBeNull();
      });
      expect(within(card('Conversion rate')).getByText('2.5%')).toBeTruthy();
      // The others still compare.
      expect(
        within(card('Orders placed')).getByTestId('kpi-delta'),
      ).toBeTruthy();
    });

    it('shows the user count and Telekom balance', async () => {
      renderDashboard();
      await screen.findByText('1,250');
      expect(within(card('Total User Count')).getByText('4,321')).toBeTruthy();
      // With kopecks, as the old /analytics page showed it.
      expect(
        within(card('Telekom Balance')).getByText('150.00 TMT'),
      ).toBeTruthy();
    });

    it('keeps two decimals of the balance', async () => {
      fetchMock.mockResolvedValue(
        ok(response(staffWidgets(), { telekomBalance: 1234.567 })),
      );
      renderDashboard();
      await screen.findByText('1,250');
      expect(
        within(card('Telekom Balance')).getByText('1,234.57 TMT'),
      ).toBeTruthy();
    });

    it('shows a dash when the balance is unknown', async () => {
      fetchMock.mockResolvedValue(
        ok(response(staffWidgets(), { telekomBalance: null })),
      );
      renderDashboard();
      await screen.findByText('1,250');
      expect(within(card('Telekom Balance')).getByText('—')).toBeTruthy();
    });

    it('formats TMT for a superuser and badges superuser-only widgets', async () => {
      fetchMock.mockResolvedValue(ok(response(superuserWidgets())));
      renderDashboard();
      await screen.findByText('84,500 TMT');

      expect(within(card('Revenue')).getByTestId('kpi-delta').textContent).toBe(
        '▲ +5.6% vs previous period',
      );
      expect(
        within(card('Average order value')).getByText('1,235 TMT'),
      ).toBeTruthy();
      expect(
        within(card('Revenue over time')).getByText('Superuser only'),
      ).toBeTruthy();
    });

    it('renders only what an admin gets back: no revenue widgets', async () => {
      renderDashboard();
      await screen.findByText('1,250');
      expect(screen.queryByRole('region', { name: 'Revenue' })).toBeNull();
      expect(
        screen.queryByRole('region', { name: 'Revenue over time' }),
      ).toBeNull();
      expect(screen.queryByText('Superuser only')).toBeNull();
    });
  });

  describe('charts', () => {
    it('plots every series on one shared, sorted axis', async () => {
      renderDashboard();
      const traffic = await screen.findByRole('region', { name: 'Traffic' });
      const chart = await within(traffic).findByTestId('line-chart');

      expect(JSON.parse(chart.dataset.x ?? '')).toEqual([
        '2026-11-26',
        '2026-11-27',
        '2026-11-28',
      ]);
      expect(JSON.parse(chart.dataset.series ?? '')).toEqual([
        { label: 'Visitors', data: [4, 5, 0] },
        { label: 'Page views (app)', data: [0, 0, 9] },
      ]);
      expect(
        within(traffic)
          .getAllByTestId('series-legend')
          .map((item) => item.textContent),
      ).toEqual(['Visitors', 'Page views (app)']);
    });

    it('describes each chart for screen readers', async () => {
      renderDashboard();
      const traffic = await screen.findByRole('region', { name: 'Traffic' });
      expect(
        within(traffic).getByRole('img', {
          name: 'Traffic, 30.10.2026 – 28.11.2026. Latest point (28.11.2026): Visitors 0, Page views (app) 9.',
        }),
      ).toBeTruthy();
    });

    it("formats the y-axis in the viewer's language", async () => {
      mockRouter.locale = 'ru';
      renderDashboard();
      const traffic = await screen.findByRole('region', { name: 'Traffic' });
      const chart = await within(traffic).findByTestId('line-chart');
      expect(chart.dataset.yLabel).toBe(
        new Intl.NumberFormat('ru-RU', {
          notation: 'compact',
          maximumFractionDigits: 1,
        }).format(1200),
      );
      expect(chart.dataset.yLabel).not.toBe('1.2K');
    });

    it('leaves room for the last x-axis label', async () => {
      renderDashboard();
      const traffic = await screen.findByRole('region', { name: 'Traffic' });
      const chart = await within(traffic).findByTestId('line-chart');
      // Half of a centred "11.2026" label at 12px.
      expect(Number(chart.dataset.marginRight)).toBeGreaterThanOrEqual(32);
    });

    it('notes that a last point covering today is still in progress', async () => {
      renderDashboard();
      const traffic = await screen.findByRole('region', { name: 'Traffic' });
      expect(
        within(traffic).getByTestId('partial-period-note').textContent,
      ).toBe("The last point includes today, which isn't over yet.");
    });

    it('adds no note when the chart ends before today', async () => {
      const widgets = staffWidgets().map((w) =>
        w.id === 'traffic'
          ? {
              ...w,
              data: {
                kind: 'timeseries' as const,
                series: [
                  {
                    key: 'visitors',
                    labelKey: 'analyticsVisitors',
                    points: [{ period: '2026-11-27', value: 5 }],
                  },
                ],
              },
            }
          : w,
      );
      fetchMock.mockResolvedValue(ok(response(widgets)));
      renderDashboard();
      const traffic = await screen.findByRole('region', { name: 'Traffic' });
      await within(traffic).findByTestId('line-chart');
      expect(within(traffic).queryByTestId('partial-period-note')).toBeNull();
    });

    it('notes the current week by its Monday', async () => {
      const widgets = staffWidgets().map((w) =>
        w.id === 'traffic'
          ? {
              ...w,
              data: {
                kind: 'timeseries' as const,
                series: [
                  {
                    key: 'visitors',
                    labelKey: 'analyticsVisitors',
                    points: [
                      { period: '2026-11-16', value: 30 },
                      { period: '2026-11-23', value: 12 },
                    ],
                  },
                ],
              },
            }
          : w,
      );
      fetchMock.mockResolvedValue(
        ok(response(widgets, { granularity: 'week' })),
      );
      const user = userEvent.setup();
      renderDashboard();
      await screen.findByText('1,250');
      // 90 days opens its charts by week.
      await user.click(screen.getByRole('button', { name: '90 days' }));
      await waitFor(() => expect(lastQuery().get('granularity')).toBe('week'));
      const traffic = screen.getByRole('region', { name: 'Traffic' });
      expect(
        await within(traffic).findByTestId('partial-period-note'),
      ).toBeTruthy();
    });

    it('fades weeks the range cuts short and says how many days they cover', async () => {
      const widgets = staffWidgets().map((w) =>
        w.id === 'traffic'
          ? {
              ...w,
              data: {
                kind: 'timeseries' as const,
                series: [
                  {
                    key: 'visitors',
                    labelKey: 'analyticsVisitors',
                    points: [
                      // 30.10 is a Friday: its week has 3 days in range.
                      {
                        period: '2026-10-26',
                        value: 3,
                        partial: { days: 3, of: 7 },
                      },
                      { period: '2026-11-02', value: 30 },
                    ],
                  },
                ],
              },
            }
          : w,
      );
      fetchMock.mockResolvedValue(ok(response(widgets)));
      const user = userEvent.setup();
      renderDashboard();
      await screen.findByText('1,250');
      const traffic = screen.getByRole('region', { name: 'Traffic' });
      await user.click(within(traffic).getByRole('button', { name: 'Week' }));

      const chart = await within(traffic).findByTestId('line-chart');
      // Labelled by its first day in range, not the Monday before it.
      expect(JSON.parse(chart.dataset.xLabels ?? '')).toEqual([
        '30.10',
        '02.11',
      ]);
      expect(JSON.parse(chart.dataset.tooltips ?? '')).toEqual([
        '30.10.2026 – 01.11.2026 (3 of 7 days)',
        '02.11.2026 – 08.11.2026',
      ]);
      expect(
        within(traffic).getByTestId('partial-points-note').textContent,
      ).toBe(
        'Faded points cover only part of their week or month, so they read lower.',
      );
    });

    it('says so when a chart has no points', async () => {
      const widgets = staffWidgets().map((w) =>
        w.id === 'traffic'
          ? { ...w, data: { kind: 'timeseries' as const, series: [] } }
          : w,
      );
      fetchMock.mockResolvedValue(ok(response(widgets)));
      renderDashboard();
      const traffic = await screen.findByRole('region', { name: 'Traffic' });
      expect(
        within(traffic).getByText('No data for this period yet.'),
      ).toBeTruthy();
      expect(within(traffic).queryByTestId('line-chart')).toBeNull();
    });
  });

  describe('funnel', () => {
    it('shows each step with its count and the conversion from the step before', async () => {
      renderDashboard();
      const funnel = await screen.findByRole('region', {
        name: 'Purchase funnel',
      });
      const steps = within(funnel).getAllByTestId('funnel-step');
      expect(steps).toHaveLength(4);
      expect(steps[0].textContent).toBe('Viewed a product200');
      expect(steps[1].textContent).toContain('Added to cart100');
      expect(steps[1].textContent).toContain('50% of the previous step');
      expect(steps[2].textContent).toContain('25% of the previous step');
      expect(steps[3].textContent).toContain('0% of the previous step');
      expect(within(funnel).getByText('Overall conversion: 0%')).toBeTruthy();
    });

    it('shows a dash for a step after an empty one, and no data for an empty funnel', async () => {
      const withSteps = (values: number[]) =>
        staffWidgets().map((w) =>
          w.id === 'funnel'
            ? {
                ...w,
                data: {
                  kind: 'funnel' as const,
                  steps: values.map((value, i) => ({
                    key: `s${i}`,
                    labelKey: 'analyticsFunnelCartAdd',
                    value,
                  })),
                },
              }
            : w,
        );

      fetchMock.mockResolvedValue(ok(response(withSteps([10, 0, 0]))));
      const { unmount } = renderDashboard();
      let funnel = await screen.findByRole('region', {
        name: 'Purchase funnel',
      });
      expect(
        within(funnel).getAllByTestId('funnel-step')[2].textContent,
      ).toContain('— of the previous step');
      unmount();

      fetchMock.mockResolvedValue(ok(response(withSteps([0, 0]))));
      renderDashboard();
      funnel = await screen.findByRole('region', { name: 'Purchase funnel' });
      expect(
        within(funnel).getByText('No data for this period yet.'),
      ).toBeTruthy();
    });
  });

  describe('top lists', () => {
    it('lists rows with value, image and link', async () => {
      renderDashboard();
      const top = await screen.findByRole('region', {
        name: 'Most viewed products',
      });
      const rows = within(top).getAllByTestId('topn-row');
      expect(rows).toHaveLength(2);
      const link = within(rows[0]).getByRole('link', { name: 'iPhone 16' });
      expect(link.getAttribute('href')).toBe('/product/iphone-16');
      expect(rows[0].querySelector('img')?.getAttribute('src')).toBe(
        '/media/p1.webp',
      );
      expect(within(rows[0]).getByText('40')).toBeTruthy();
      expect(within(rows[1]).queryByRole('link')).toBeNull();
      expect(rows[1].querySelector('img')).toBeNull();
    });

    it('translates breakdown values but leaves search terms alone', async () => {
      renderDashboard();
      await screen.findByRole('region', { name: 'Platforms' });
      expect(within(card('Languages')).getByText('Turkmen')).toBeTruthy();
      const device = card('Devices');
      expect(within(device).getByText('Phone')).toBeTruthy();
      expect(within(device).getByText('Unknown')).toBeTruthy();
      expect(within(card('Top searches')).getByText('ru')).toBeTruthy();
    });

    it('shows visitors, visits and views per breakdown value', async () => {
      renderDashboard();
      const platform = await screen.findByRole('region', {
        name: 'Platforms',
      });
      const rows = within(platform).getAllByTestId('breakdown-row');
      expect(
        rows.map((row) => [
          within(row).getByText(/^(Website|App)$/).textContent,
          within(row).getByTestId('breakdown-visitors').textContent,
          within(row).getByTestId('breakdown-detail').textContent,
        ]),
      ).toEqual([
        ['Website', '1,447 visitors', '1,789 visits · 15,485 page views'],
        ['App', '119 visitors', '289 visits · 7,744 page views'],
      ]);
      // The visitor count is the emphasised figure.
      expect(
        within(rows[0]).getByText('1,447', { selector: 'strong' }),
      ).toBeTruthy();
    });

    it('uses singular forms for one', async () => {
      renderDashboard();
      const device = await screen.findByRole('region', { name: 'Devices' });
      const unknown = within(device).getAllByTestId('breakdown-row')[1];
      expect(
        within(unknown).getByTestId('breakdown-visitors').textContent,
      ).toBe('1 visitor');
      expect(within(unknown).getByTestId('breakdown-detail').textContent).toBe(
        '1 visit · 1 page view',
      );
    });

    it('says so when a list is empty', async () => {
      renderDashboard();
      const zero = await screen.findByRole('region', {
        name: 'Searches with no results',
      });
      expect(
        within(zero).getByText('No data for this period yet.'),
      ).toBeTruthy();
    });
  });

  it('shows an error in each failed widget and the rest as usual', async () => {
    const failed = new Set(['kpi_sessions', 'traffic', 'top_products']);
    fetchMock.mockResolvedValue(
      ok(
        response(
          staffWidgets().map((w) =>
            failed.has(w.id) ? { ...w, data: null } : w,
          ),
        ),
      ),
    );
    renderDashboard();
    await screen.findByText('1,250');

    expect(
      within(card('Visits')).getByText('Could not load this block.'),
    ).toBeTruthy();
    expect(
      within(card('Traffic')).getByText('Could not load this block.'),
    ).toBeTruthy();
    expect(
      within(card('Most viewed products')).getByText(
        'Could not load this block.',
      ),
    ).toBeTruthy();
    expect(
      within(card('Visitors')).queryByText('Could not load this block.'),
    ).toBeNull();
    // One polite announcement, not an alert per card.
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    expect(screen.getByRole('status').textContent).toBe(
      'Blocks that could not load: 3.',
    );
    expect(
      within(card('Platforms')).getAllByTestId('breakdown-row'),
    ).toHaveLength(2);
  });

  describe('page speed', () => {
    const regionNames = () =>
      screen
        .getAllByRole('region')
        .map((region) => region.getAttribute('aria-label'))
        .filter(Boolean);

    it('puts the load times in their own section after everything else', async () => {
      renderDashboard();
      await screen.findByText('1,250');
      const before = regionNames();
      expect(screen.queryByTestId('analytics-page-speed')).toBeNull();
      cleanup();

      // The API answers in catalog order, with the load times in between.
      const [kpis, rest] = [
        staffWidgets().slice(0, 5),
        staffWidgets().slice(5),
      ];
      const speed = speedWidgets();
      fetchMock.mockResolvedValue(
        ok(
          response([...kpis, ...speed.slice(0, 2), ...rest, ...speed.slice(2)]),
        ),
      );
      renderDashboard();
      const section = await screen.findByRole('region', {
        name: 'Page speed',
      });

      const speedNames = [
        'Main content',
        'App start',
        'Load times',
        'Speed by page',
        'Speed by platform',
        'Speed by device',
        'Speed by address',
      ];
      expect(regionNames()).toEqual([...before, ...speedNames]);
      speedNames.forEach((name) =>
        expect(within(section).getByRole('region', { name })).toBeTruthy(),
      );
      expect(
        within(section).getByRole('heading', { level: 2, name: 'Page speed' }),
      ).toBeTruthy();
      expect(
        within(section).getAllByRole('heading', { level: 3 }),
      ).toHaveLength(5);
      expect(within(section).getByText(/not an average/)).toBeTruthy();
    });

    it('shows times in seconds, gaps as gaps and unmeasured numbers as a dash', async () => {
      fetchMock.mockResolvedValue(
        ok(response([...staffWidgets(), ...speedWidgets()])),
      );
      renderDashboard();
      const main = await screen.findByRole('region', { name: 'Main content' });
      expect(within(main).getByText('2.6 s')).toBeTruthy();
      expect(within(main).getByTestId('kpi-delta').textContent).toBe(
        '▼ −20% vs previous period',
      );
      expect(within(card('App start')).getByText('—')).toBeTruthy();

      const chart = await within(card('Load times')).findByTestId('line-chart');
      expect(chart.dataset.yLabel).toBe('1.2 s');
      expect(JSON.parse(chart.dataset.series ?? '')).toEqual([
        { label: 'Main content', data: [2400, null, 2640] },
      ]);
      expect(
        within(card('Speed by address'))
          .getAllByTestId('timing-row')
          .map((row) => row.textContent),
      ).toEqual([
        expect.stringMatching(/^VPN addressSlowest120 loads/),
        expect.stringMatching(/^Main address119 loads/),
      ]);
      // "No data" isn't a failure.
      expect(screen.getByRole('status').textContent).toBe('');
    });

    it('counts failed load-time blocks with the others', async () => {
      const failed = new Set(['kpi_sessions', 'kpi_load_lcp', 'load_by_page']);
      fetchMock.mockResolvedValue(
        ok(
          response(
            [...staffWidgets(), ...speedWidgets()].map((w) =>
              failed.has(w.id) ? { ...w, data: null } : w,
            ),
          ),
        ),
      );
      renderDashboard();
      await screen.findByRole('region', { name: 'Page speed' });
      ['Main content', 'Speed by page'].forEach((name) =>
        expect(
          within(card(name)).getByText('Could not load this block.'),
        ).toBeTruthy(),
      );
      expect(screen.getByRole('status').textContent).toBe(
        'Blocks that could not load: 3.',
      );
    });

    it('refetches only the load chart when its interval changes', async () => {
      fetchMock.mockResolvedValue(
        ok(response([...staffWidgets(), ...speedWidgets()])),
      );
      const user = userEvent.setup();
      renderDashboard();
      const chart = await screen.findByRole('region', { name: 'Load times' });
      await user.click(within(chart).getByRole('button', { name: 'Week' }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      expect(lastQuery().get('widgets')).toBe('load_times');
      expect(lastQuery().get('granularity')).toBe('week');
    });
  });

  it('shows a retry when the whole request fails', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce({ success: false, message: 'Forbidden' });
    renderDashboard();

    expect(
      await screen.findByText('Could not load analytics. Please try again.'),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await screen.findByText('1,250');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      screen.queryByText('Could not load analytics. Please try again.'),
    ).toBeNull();
  });

  describe('definitions', () => {
    it('explains ambiguous metrics behind an info icon', async () => {
      const user = userEvent.setup();
      renderDashboard();
      await screen.findByText('1,250');

      const hint = within(card('Visits')).getByRole('button', {
        name: /ends after 30 minutes without activity/,
      });
      await user.hover(hint);
      expect(
        await screen.findByRole('tooltip', {
          name: /ends after 30 minutes without activity/,
        }),
      ).toBeTruthy();

      await user.unhover(hint);
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());

      // Phones have no hover: a tap opens it, a tap elsewhere closes it.
      await user.click(hint);
      expect(await screen.findByRole('tooltip')).toBeTruthy();
      await user.click(screen.getByText('Period'));
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());

      // Top lists say they count every view, not unique visitors.
      expect(
        within(card('Most viewed products')).getByRole('button', {
          name: /repeat views included \(not unique visitors\)/,
        }),
      ).toBeTruthy();

      // Titles that already say what they count get no icon.
      expect(
        within(card('Traffic')).queryByTestId('analytics-hint'),
      ).toBeNull();
    });

    it('says what each breakdown counts and labels the range row', async () => {
      renderDashboard();
      await screen.findByText('1,250');
      for (const title of ['Platforms', 'Languages', 'Devices']) {
        expect(
          within(card(title)).getByRole('button', {
            name: /counts in each row/,
          }),
        ).toBeTruthy();
      }
      expect(screen.getByText('Period')).toBeTruthy();
      // There is no page-wide grouping any more: charts have their own.
      expect(screen.queryByText('Group charts by')).toBeNull();
    });
  });

  describe('controls', () => {
    it('requests a preset range once per click', async () => {
      const user = userEvent.setup();
      renderDashboard();
      await screen.findByText('1,250');

      await user.click(screen.getByRole('button', { name: '7 days' }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      expect(lastQuery().get('from')).toBe('2026-11-22');
      expect(lastQuery().get('to')).toBe(TODAY);
      expect(
        screen
          .getByRole('button', { name: '7 days' })
          .getAttribute('aria-pressed'),
      ).toBe('true');

      await user.click(screen.getByRole('button', { name: '12 months' }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
      expect(lastQuery().get('from')).toBe('2025-11-29');

      await user.click(screen.getByRole('button', { name: '90 days' }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
      expect(lastQuery().get('from')).toBe('2026-08-31');
    });

    it("changes only the chart's grouping when a chart's interval changes", async () => {
      const user = userEvent.setup();
      renderDashboard();
      await screen.findByText('1,250');
      expect(lastQuery().get('granularity')).toBe('day');

      const traffic = screen.getByRole('region', { name: 'Traffic' });
      await user.click(within(traffic).getByRole('button', { name: 'Week' }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      // Only this chart is fetched again, over the same days.
      expect(lastQuery().get('widgets')).toBe('traffic');
      expect(lastQuery().get('granularity')).toBe('week');
      expect(lastQuery().get('from')).toBe('2026-10-30');
      expect(lastQuery().get('to')).toBe(TODAY);
      expect(screen.getByTestId('analytics-range').textContent).toBe(
        '30.10.2026 – 28.11.2026',
      );
      expect(within(card('Visitors')).getByText('1,250')).toBeTruthy();
      expect(
        within(traffic)
          .getByRole('button', { name: 'Week' })
          .getAttribute('aria-pressed'),
      ).toBe('true');

      // Back to the default interval: the dashboard's own data, no request.
      await user.click(within(traffic).getByRole('button', { name: 'Day' }));
      expect(await within(traffic).findByTestId('line-chart')).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('opens charts at an interval that suits the range, without moving it', async () => {
      const user = userEvent.setup();
      renderDashboard();
      await screen.findByText('1,250');

      await user.click(screen.getByRole('button', { name: '90 days' }));
      await waitFor(() => expect(lastQuery().get('granularity')).toBe('week'));
      expect(lastQuery().get('from')).toBe('2026-08-31');

      await user.click(screen.getByRole('button', { name: '12 months' }));
      await waitFor(() => expect(lastQuery().get('granularity')).toBe('month'));
      // Not moved back to 01.11.2025: the cards cover exactly 12 months.
      expect(lastQuery().get('from')).toBe('2025-11-29');
      expect(screen.getByTestId('analytics-range').textContent).toBe(
        '29.11.2025 – 28.11.2026',
      );
      // A point a day over a year is unreadable, so it isn't offered.
      const traffic = screen.getByRole('region', { name: 'Traffic' });
      expect(
        (
          within(traffic).getByRole('button', {
            name: 'Day',
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true);
    });

    it('keeps a picked interval until the range changes', async () => {
      const user = userEvent.setup();
      renderDashboard();
      await screen.findByText('1,250');
      const traffic = screen.getByRole('region', { name: 'Traffic' });
      const pressed = (name: string) =>
        within(screen.getByRole('region', { name: 'Traffic' }))
          .getByRole('button', { name })
          .getAttribute('aria-pressed');

      await user.click(within(traffic).getByRole('button', { name: 'Week' }));
      expect(pressed('Week')).toBe('true');

      await user.click(screen.getByRole('button', { name: '7 days' }));
      await waitFor(() => expect(lastQuery().get('from')).toBe('2026-11-22'));
      expect(pressed('Day')).toBe('true');
      expect(
        (
          within(screen.getByRole('region', { name: 'Traffic' })).getByRole(
            'button',
            { name: 'Week' },
          ) as HTMLButtonElement
        ).disabled,
      ).toBe(true);
    });

    it('takes a custom range, and holds off while it is invalid', async () => {
      const user = userEvent.setup();
      renderDashboard();
      await screen.findByText('1,250');

      await user.click(screen.getByRole('button', { name: 'Custom' }));
      const from = screen.getByTestId('analytics-from') as HTMLInputElement;
      const to = screen.getByTestId('analytics-to') as HTMLInputElement;
      expect(from.value).toBe('2026-10-30');
      expect(to.value).toBe(TODAY);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      fireEvent.change(from, { target: { value: '2026-12-01' } });
      expect(
        screen.getByText('The start date must not be after the end date.'),
      ).toBeTruthy();

      fireEvent.change(from, { target: { value: '2020-01-01' } });
      expect(
        screen.getByText('Pick a period of at most two years.'),
      ).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      fireEvent.change(from, { target: { value: '2026-11-01' } });
      fireEvent.change(to, { target: { value: '2026-11-15' } });
      await waitFor(() => expect(lastQuery().get('to')).toBe('2026-11-15'));
      expect(lastQuery().get('from')).toBe('2026-11-01');
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('asks for both dates while one is empty, and keeps dates in bounds', async () => {
      const user = userEvent.setup();
      renderDashboard();
      await screen.findByText('1,250');
      await user.click(screen.getByRole('button', { name: 'Custom' }));
      const from = screen.getByTestId('analytics-from') as HTMLInputElement;
      const to = screen.getByTestId('analytics-to') as HTMLInputElement;

      expect(from.min).toBe('2020-01-01');
      expect(from.max).toBe(TODAY);
      expect(to.min).toBe('2020-01-01');
      expect(to.max).toBe(TODAY);

      // A date input reports '' while its date is only partly typed.
      fireEvent.change(to, { target: { value: '' } });
      expect(screen.getByRole('alert').textContent).toBe('Enter both dates.');

      fireEvent.change(to, { target: { value: TODAY } });
      fireEvent.change(from, { target: { value: '0001-01-01' } });
      expect(screen.getByRole('alert').textContent).toBe(
        'Pick dates between 01.01.2020 and 28.11.2026.',
      );
      fireEvent.change(from, { target: { value: '2026-11-01' } });
      fireEvent.change(to, { target: { value: '2026-11-29' } });
      expect(screen.getByRole('alert').textContent).toBe(
        'Pick dates between 01.01.2020 and 28.11.2026.',
      );
      // Nothing out of bounds was requested.
      requestedPaths().forEach((path) => {
        const query = new URLSearchParams(path.split('?')[1]);
        expect(query.get('from')! >= '2020-01-01').toBe(true);
        expect(query.get('to')! <= TODAY).toBe(true);
      });
    });
  });
});

describe('useAshgabatToday', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts down to just after the next Ashgabat midnight', () => {
    // 18:59:59 UTC is 23:59:59 in Ashgabat.
    expect(msUntilAshgabatMidnight(Date.parse('2026-11-27T18:59:59Z'))).toBe(
      2_000,
    );
    expect(msUntilAshgabatMidnight(Date.parse('2026-11-27T19:00:00Z'))).toBe(
      86_401_000,
    );
  });

  it('moves to the new day at midnight, and on focus after a sleep', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-27T18:59:00Z')); // 23:59 Ashgabat
    const { result } = renderHook(() => useAshgabatToday());
    expect(result.current).toBe('2026-11-27');

    act(() => {
      vi.advanceTimersByTime(61_000);
    });
    expect(result.current).toBe('2026-11-28');

    // A sleeping laptop: the clock jumps, no timer has fired yet.
    vi.setSystemTime(new Date('2026-11-29T20:00:00Z'));
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(result.current).toBe('2026-11-30');
  });

  it('keeps a fixed day as given', () => {
    const { result } = renderHook(() => useAshgabatToday('2026-01-01'));
    expect(result.current).toBe('2026-01-01');
  });

  it('moves presets on with the day', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-11-27T18:59:30Z')); // 23:59:30 Ashgabat
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'me', grade: 'ADMIN' } as never,
      setUser: vi.fn(),
      accessToken: 'token',
      setAccessToken: vi.fn(),
      isLoading: false,
    });
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
    fetchMock.mockReset().mockResolvedValue(ok(response(staffWidgets())));
    mockRouter.locale = 'en';
    renderWithProviders(
      createElement(
        SWRConfig,
        { value: { provider: () => new Map(), dedupingInterval: 0 } },
        createElement(AnalyticsDashboard),
      ),
      { locale: 'en' },
    );
    await waitFor(() => expect(lastQuery().get('to')).toBe('2026-11-27'));

    act(() => {
      vi.advanceTimersByTime(31_000);
    });
    await waitFor(() => expect(lastQuery().get('to')).toBe('2026-11-28'));
    expect(lastQuery().get('from')).toBe('2026-10-30');
  });

  describe('overview variant', () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mockRouter.locale = 'en';
      vi.mocked(useUserContext).mockReturnValue({
        user: { id: 'me', grade: 'SUPERUSER' } as never,
        setUser: vi.fn(),
        accessToken: 'token',
        setAccessToken: vi.fn(),
        isLoading: false,
      });
      vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
    });

    const renderOverview = () =>
      renderWithProviders(
        createElement(
          SWRConfig,
          { value: { provider: () => new Map(), dedupingInterval: 0 } },
          createElement(AnalyticsDashboard, { today: TODAY, overview: true }),
        ),
        { locale: 'en' },
      );

    it('asks only for revenue and the top 7 products, weekly, over 30 days', async () => {
      fetchMock.mockResolvedValue(
        ok(response([...staffWidgets(), ...superuserWidgets().slice(-1)])),
      );
      renderOverview();
      await screen.findByTestId('widget-revenue');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const query = lastQuery();
      expect(query.get('limit')).toBe('7');
      expect(query.get('widgets')).toBe('revenue,top_products');
      expect(query.get('granularity')).toBe('week');
      expect(query.get('from')).toBe('2026-10-30');
      expect(query.get('to')).toBe(TODAY);
    });

    it('shows only the revenue chart and top products', async () => {
      fetchMock.mockResolvedValue(
        ok(
          response([
            ...staffWidgets(),
            ...superuserWidgets().slice(-1),
            ...speedWidgets(),
          ]),
        ),
      );
      renderOverview();
      await screen.findByTestId('widget-revenue');
      expect(
        [...screen.getByTestId('overview-analytics').children].map((child) =>
          child.getAttribute('data-testid'),
        ),
      ).toEqual(['widget-revenue', 'widget-top_products']);
      expect(screen.queryByTestId('analytics-page-speed')).toBeNull();
      // The numbers are the Overview's own tiles now.
      expect(screen.queryByText('Total User Count')).toBeNull();
      expect(screen.queryByText('Telekom Balance')).toBeNull();
      expect(screen.getByTestId('widget-revenue')).toBeTruthy();
      expect(screen.getByTestId('widget-top_products')).toBeTruthy();
      // No range controls, KPI cards, funnel, other lists or breakdowns.
      expect(screen.queryByTestId('analytics-range')).toBeNull();
      expect(screen.queryByRole('region', { name: 'Visitors' })).toBeNull();
      expect(screen.queryByTestId('widget-funnel')).toBeNull();
      expect(screen.queryByTestId('widget-top_searches')).toBeNull();
      expect(screen.queryByTestId('widget-by_platform')).toBeNull();
    });
  });
});
