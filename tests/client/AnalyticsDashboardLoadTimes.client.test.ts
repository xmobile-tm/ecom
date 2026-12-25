// @vitest-environment jsdom

import type {
  KpiData,
  MetricUnit,
  TimeseriesData,
  TimingRow,
} from '@/lib/analytics/metrics/types';
import ch from '@/i18n/ch.json';
import en from '@/i18n/en.json';
import ru from '@/i18n/ru.json';
import tk from '@/i18n/tk.json';
import tr from '@/i18n/tr.json';
import KpiCard from '@/pages/admin/analytics/KpiCard';
import TimeseriesChart from '@/pages/admin/analytics/TimeseriesChart';
import TimingTable from '@/pages/admin/analytics/TimingTable';
import { onlineGreen, red } from '@/styles/theme';
import { screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;

describe('KpiCard', () => {
  const renderKpi = (unit: MetricUnit, data: KpiData | null) =>
    renderWithProviders(
      createElement(KpiCard, {
        title: 'Main content',
        unit,
        data,
        locale: 'en',
      }),
      { locale: 'en' },
    );
  const deltaColor = () =>
    getComputedStyle(screen.getByTestId('kpi-delta').firstElementChild!).color;

  it('shows a shorter time in green, with the arrow pointing down', () => {
    renderKpi('ms', { kind: 'kpi', value: 1500, previous: 2000 });
    expect(screen.getByText('1.5 s')).toBeTruthy();
    const delta = screen.getByTestId('kpi-delta');
    expect(delta.dataset.direction).toBe('down');
    expect(delta.textContent).toBe('▼ −25% vs previous period');
    expect(deltaColor()).toBe(rgb(onlineGreen));
    expect(screen.getByTestId('kpi-delta-label').textContent).toBe(
      'Down 25% vs previous period',
    );
  });

  it('shows a longer time in red, with the arrow pointing up', () => {
    renderKpi('ms', { kind: 'kpi', value: 2500, previous: 2000 });
    const delta = screen.getByTestId('kpi-delta');
    expect(delta.dataset.direction).toBe('up');
    expect(delta.textContent).toContain('▲ +25%');
    expect(deltaColor()).toBe(rgb(red));
    expect(screen.getByTestId('kpi-delta-label').textContent).toBe(
      'Up 25% vs previous period',
    );
  });

  it.each([
    ['count', 5, 4, onlineGreen],
    ['count', 4, 5, red],
    ['tmt', 5, 4, onlineGreen],
    ['percent', 4, 5, red],
  ] as const)(
    'keeps more as better for %s (%d after %d)',
    (unit, value, previous, color) => {
      renderKpi(unit, { kind: 'kpi', value, previous });
      expect(deltaColor()).toBe(rgb(color));
    },
  );

  it('shows a dash, not 0 or an error, when nothing was measured', () => {
    renderKpi('ms', { kind: 'kpi', value: null, previous: 2000 });
    const dash = screen.getByText('—');
    expect(dash.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByText('no data').className).toBe('sr-only');
    expect(screen.queryByTestId('kpi-delta')).toBeNull();
    expect(screen.queryByText(en.analyticsWidgetError)).toBeNull();
    expect(screen.queryByText(/0/)).toBeNull();
  });

  it('shows no change without a previous time', () => {
    renderKpi('ms', { kind: 'kpi', value: 350, previous: null });
    expect(screen.getByText('0.35 s')).toBeTruthy();
    expect(screen.queryByTestId('kpi-delta')).toBeNull();
  });

  it('still says when the widget failed', () => {
    renderKpi('ms', null);
    expect(screen.getByText(en.analyticsWidgetError)).toBeTruthy();
    expect(screen.queryByText('—')).toBeNull();
  });
});

describe('TimingTable', () => {
  const row = (key: string, extra: Partial<TimingRow> = {}): TimingRow => ({
    key,
    loads: 100,
    ttfb: 300,
    fcp: 1000,
    lcp: 1840,
    nav: 350,
    ...extra,
  });
  const renderTable = (
    rows: TimingRow[],
    widgetId = 'load_by_page',
    locale = 'en',
    messages: Record<string, string> = en,
  ) =>
    renderWithProviders(
      createElement(TimingTable, {
        widgetId,
        data: { kind: 'timing', rows },
        locale,
      }),
      { locale, messages },
    );
  const rowsOnScreen = () => screen.getAllByTestId('timing-row');

  it('shows the loads and the four times of each value, named', () => {
    renderTable([row('product', { loads: 1234 })]);
    const [product] = rowsOnScreen();
    expect(within(product).getByText('Product')).toBeTruthy();
    expect(within(product).getByTestId('timing-loads').textContent).toBe(
      '1,234 loads',
    );
    expect(
      ['fcp', 'lcp', 'ttfb', 'nav'].map((key) => {
        const cell = within(product).getByTestId(`timing-${key}`);
        return [
          cell.querySelector('dt')?.textContent,
          cell.querySelector('dd')?.textContent,
        ];
      }),
    ).toEqual([
      ['First content', '1 s'],
      ['Main content', '1.8 s'],
      ['Server response', '0.3 s'],
      ['Moving between pages', '0.35 s'],
    ]);
  });

  it('keeps the order it is given and marks the slowest value', () => {
    renderTable([
      row('product', { fcp: 4000 }),
      row('home', { fcp: 1000 }),
      row('chat', { fcp: null }),
    ]);
    const rows = rowsOnScreen();
    expect(within(rows[0]).getByText('Product')).toBeTruthy();
    expect(within(rows[1]).getByText('Home page')).toBeTruthy();
    expect(screen.getAllByTestId('timing-slowest')).toHaveLength(1);
    expect(within(rows[0]).getByText('Slowest')).toBeTruthy();
    expect(
      rows.map((r) => within(r).getByTestId('timing-bar').style.width),
    ).toEqual(['100%', '25%', '0%']);
  });

  it('calls nothing the slowest when there is nothing to compare', () => {
    renderTable([row('main'), row('relay', { fcp: null })], 'load_by_site');
    expect(screen.queryByTestId('timing-slowest')).toBeNull();
  });

  it("doesn't let a handful of loads be the slowest or set the scale", () => {
    renderTable([
      row('chat', { loads: 1, fcp: 9500 }),
      row('product', { loads: 5000, fcp: 2000 }),
      row('home', { loads: 20, fcp: 1000 }),
      row('sale', { loads: 19, fcp: 1500 }),
    ]);
    const rows = rowsOnScreen();
    // Still in the order it came in.
    expect(within(rows[0]).getByText('Chat')).toBeTruthy();
    expect(screen.getAllByTestId('timing-slowest')).toHaveLength(1);
    expect(within(rows[1]).getByTestId('timing-slowest')).toBeTruthy();
    const bars = rows.map((r) => within(r).getByTestId('timing-bar'));
    expect(bars.map((bar) => bar.style.width)).toEqual([
      '100%',
      '100%',
      '50%',
      '75%',
    ]);
    expect(
      bars.map((bar) => getComputedStyle(bar).backgroundColor === rgb(red)),
    ).toEqual([false, true, false, false]);
  });

  it('calls nothing the slowest unless two values have enough loads', () => {
    const { unmount } = renderTable([
      row('chat', { loads: 19, fcp: 4000 }),
      row('product', { loads: 5000, fcp: 2000 }),
    ]);
    expect(screen.queryByTestId('timing-slowest')).toBeNull();
    unmount();

    // Too few everywhere: the bars still compare.
    renderTable([
      row('product', { loads: 3, fcp: 4000 }),
      row('home', { loads: 2, fcp: 1000 }),
    ]);
    expect(screen.queryByTestId('timing-slowest')).toBeNull();
    expect(
      screen.getAllByTestId('timing-bar').map((bar) => bar.style.width),
    ).toEqual(['100%', '25%']);
  });

  it('shows a dash for a time nobody measured', () => {
    // Only opened from inside the site: no full load.
    renderTable([row('cart', { loads: 0, fcp: null, lcp: null, ttfb: null })]);
    const [cart] = rowsOnScreen();
    ['fcp', 'lcp', 'ttfb'].forEach((key) => {
      const cell = within(cart).getByTestId(`timing-${key}`);
      expect(within(cell).getByText('—')).toBeTruthy();
      expect(within(cell).getByText('no data').className).toBe('sr-only');
    });
    expect(within(cart).getByTestId('timing-nav').textContent).toContain(
      '0.35 s',
    );
    expect(within(cart).getByTestId('timing-loads').textContent).toBe(
      '0 loads',
    );
  });

  it.each([
    ['load_by_platform', 'APP', 'App'],
    ['load_by_device', 'mobile', 'Phone'],
    ['load_by_site', 'relay', 'VPN address'],
    ['load_by_page', 'brand_new', 'brand_new'],
    ['load_by_page', '', 'Unknown'],
  ])('labels %s value "%s" as %s', (widgetId, key, expected) => {
    renderTable([row(key)], widgetId);
    expect(screen.getByText(expected)).toBeTruthy();
  });

  it('says so when there are no rows', () => {
    renderTable([]);
    expect(screen.getByText(en.analyticsNoData)).toBeTruthy();
  });

  it.each([
    ['ru', ru, 1, '1 загрузка', '1,8 с'],
    ['ru', ru, 3, '3 загрузки', '1,8 с'],
    ['ru', ru, 12, '12 загрузок', '1,8 с'],
    ['tk', tk, 3, '3 açylyş', '1,8 sek'],
    ['tr', tr, 3, '3 yükleme', '1,8 sn'],
    ['ch', ch, 3, '3 zagruzka', '1,8 sek'],
    ['en', en, 1, '1 load', '1.8 s'],
  ] as [string, Record<string, string>, number, string, string][])(
    'reads right in %s (%#)',
    (locale, messages, loads, loadsText, time) => {
      renderTable(
        [row('product', { loads })],
        'load_by_page',
        locale,
        messages,
      );
      expect(screen.getByTestId('timing-loads').textContent).toBe(loadsText);
      expect(screen.getByTestId('timing-lcp').textContent).toContain(time);
    },
  );
});

// The real chart library: only it can say whether a gap is a gap.
describe('TimeseriesChart', () => {
  const realGetComputedStyle = window.getComputedStyle;

  beforeEach(() => {
    // jsdom has no layout; the chart takes its size from computed styles.
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
      const style = realGetComputedStyle.call(window, element);
      return new Proxy(style, {
        get: (target, key) => {
          if (key === 'width') return '600px';
          if (key === 'height') return '240px';
          const value = Reflect.get(target, key, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    });
  });
  afterEach(() => vi.restoreAllMocks());

  /** Points on consecutive days from 1 October. */
  const series = (
    values: (number | null)[],
    key = 'loadLcp',
    labelKey = 'analyticsLoadLcp',
  ): TimeseriesData['series'][number] => ({
    key,
    labelKey,
    points: values.map((value, index) => ({
      period: new Date(Date.UTC(2026, 9, 1 + index)).toISOString().slice(0, 10),
      value,
    })),
  });

  const renderChart = (
    data: TimeseriesData['series'],
    props: Partial<Parameters<typeof TimeseriesChart>[0]> = {},
  ) =>
    renderWithProviders(
      createElement(TimeseriesChart, {
        unit: 'ms',
        granularity: 'day',
        data: { kind: 'timeseries', series: data },
        locale: 'en',
        title: 'Load times',
        from: '2026-10-01',
        to: '2026-11-28',
        ...props,
      }),
      { locale: 'en' },
    );

  const line = async (container: HTMLElement) => {
    await vi.waitFor(
      () =>
        expect(container.querySelector('.MuiLineElement-root')).toBeTruthy(),
      { timeout: 10_000 },
    );
    return container.querySelector('.MuiLineElement-root')!;
  };
  const marks = (container: HTMLElement) =>
    container.querySelectorAll('.MuiMarkElement-root');
  /** Separate strokes: each starts with a move. */
  const strokes = (path: Element) =>
    (path.getAttribute('d') ?? '').split('M').length - 1;

  it('breaks the line where nothing was measured', async () => {
    const { container } = renderChart([
      series([1000, 1200, null, null, 900, 800]),
    ]);
    expect(strokes(await line(container))).toBe(2);
    expect(marks(container)).toHaveLength(4);
  });

  it('counts a missing period as 0 for other units', async () => {
    const { container } = renderChart(
      [
        series([5, 6, 7], 'visitors', 'analyticsVisitors'),
        series([5], 'sessions', 'analyticsSessions'),
      ],
      { unit: 'count' },
    );
    await line(container);
    expect(marks(container)).toHaveLength(6);
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain(
      'Visitors 7, Visits 0.',
    );
  });

  it('marks a lone point between gaps on a long chart, and only that', async () => {
    const values: (number | null)[] = Array.from({ length: 40 }, () => 1000);
    values[9] = null;
    values[11] = null;
    const { container } = renderChart([series(values)]);
    await line(container);
    expect(marks(container)).toHaveLength(1);
  });

  it('marks a lone first and last point too', async () => {
    const values: (number | null)[] = Array.from({ length: 40 }, () => 1000);
    values[1] = null;
    values[38] = null;
    const { container } = renderChart([series(values)]);
    await line(container);
    expect(marks(container)).toHaveLength(2);
  });

  it('labels the axis in seconds from 0, each tick once', async () => {
    const { container } = renderChart([series([1010, 1290, 1150])]);
    await line(container);
    const labels = [
      ...container.querySelectorAll(
        '.MuiChartsAxis-directionY .MuiChartsAxis-tickLabel',
      ),
    ].map((tick) => tick.textContent);
    expect(labels.length).toBeGreaterThan(2);
    expect(labels[0]).toBe('0 s');
    expect(new Set(labels).size).toBe(labels.length);
    labels.forEach((text) => expect(text).toMatch(/^\d(\.\d{1,2})? s$/));
  });

  it('tells screen readers there is no data for the latest point', () => {
    renderChart([
      series([1000, 1840]),
      series([350, null], 'loadNav', 'analyticsLoadNav'),
    ]);
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe(
      'Load times, 01.10.2026 – 28.11.2026. Latest point (02.10.2026): Main content 1.8 s, Moving between pages no data.',
    );
  });

  it.each([
    ['no series', []],
    ['only gaps', [series([null, null])]],
  ])('says there is no data with %s', (_name, data) => {
    renderChart(data);
    expect(screen.getByText(en.analyticsNoData)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('notes a last point that includes today, but not a gap', () => {
    const { unmount } = renderChart([series([1000, 1100])], {
      today: '2026-10-02',
    });
    expect(screen.getByTestId('partial-period-note')).toBeTruthy();
    unmount();
    renderChart([series([1000, null])], { today: '2026-10-02' });
    expect(screen.queryByTestId('partial-period-note')).toBeNull();
  });

  it("doesn't say that times over part of a week read lower", () => {
    const partial = (labelKey: string): TimeseriesData['series'] => [
      {
        key: 's',
        labelKey,
        points: [
          { period: '2026-09-28', value: 1000, partial: { days: 4, of: 7 } },
          { period: '2026-10-05', value: 1100 },
        ],
      },
    ];
    const { unmount } = renderChart(partial('analyticsLoadLcp'), {
      granularity: 'week',
    });
    expect(screen.getByTestId('partial-points-note').textContent).toBe(
      en.analyticsPartialPointsTimeNote,
    );
    unmount();
    renderChart(partial('analyticsVisitors'), {
      granularity: 'week',
      unit: 'count',
    });
    expect(screen.getByTestId('partial-points-note').textContent).toBe(
      en.analyticsPartialPointsNote,
    );
  });
});
