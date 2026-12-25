import { Prisma, PrismaClient } from '@prisma/client';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { LOAD_BUCKETS, PAGE_TYPES } from '@/lib/analytics/loadTimes';
import type { MetricId } from '@/lib/analytics/metrics/catalog';
import type {
  KpiData,
  MetricQueryParams,
  TimeseriesData,
  TimingData,
  WidgetData,
} from '@/lib/analytics/metrics/types';

import { generateSeed } from '../../scripts/analytics/generate';
import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import {
  D1,
  insertEvents,
  NOW,
  OLD_NOW,
  useSessionTimeZone,
  V,
  wipeAnalytics,
} from './shared/analytics-fixture';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

type Ev = Parameters<typeof insertEvents>[1][number];

const LOAD_WIDGETS = [
  'kpi_load_lcp',
  'kpi_load_fcp',
  'kpi_load_ttfb',
  'kpi_load_nav',
  'kpi_app_start',
  'load_times',
  'load_by_page',
  'load_by_platform',
  'load_by_device',
  'load_by_site',
] as const satisfies readonly MetricId[];

const METRICS = [
  'load_ttfb',
  'load_fcp',
  'load_lcp',
  'load_nav',
  'load_app_start',
];

const times = (n: number, event: Ev): Ev[] =>
  Array.from({ length: n }, () => event);

const load = (
  at: string,
  props: Prisma.InputJsonValue,
  platform: Ev['platform'] = 'WEB',
): Ev => ({ at, name: 'page_load', v: V.A, platform, props });

const view = (
  at: string,
  props: Prisma.InputJsonValue | undefined,
  platform: Ev['platform'] = 'WEB',
): Ev => ({ at, name: 'page_view', v: V.A, platform, props });

describe('load times (integration)', () => {
  let prisma: PrismaClient;
  let rollup: typeof import('@/lib/analytics/rollup');
  let metrics: typeof import('@/lib/analytics/metrics');

  /** The day's load_* rows as `metric|dimension|dimensionValue` → value. */
  const loadRowsOf = async (day: string) => {
    const rows = await prisma.analyticsDaily.findMany({
      where: {
        day: new Date(`${day}T00:00:00Z`),
        metric: { startsWith: 'load_' },
      },
    });
    return Object.fromEntries(
      rows.map((r) => [
        `${r.metric}|${r.dimension}|${r.dimensionValue}`,
        Number(r.value),
      ]),
    );
  };

  const store = (
    day: string,
    metric: string,
    dimension: string,
    values: Record<string, number>,
  ) =>
    prisma.analyticsDaily.createMany({
      data: Object.entries(values).map(([dimensionValue, value]) => ({
        day: new Date(`${day}T00:00:00Z`),
        metric,
        dimension,
        dimensionValue,
        value: BigInt(value),
      })),
    });

  const query = (
    id: MetricId,
    params: Partial<MetricQueryParams> & { from: string; to: string },
    now: Date = NOW,
  ): Promise<WidgetData> =>
    metrics.queryWidget(
      id,
      { granularity: 'day', limit: 10, locale: 'en', ...params },
      { now },
    );

  const kpi = async (id: MetricId, from: string, to: string) => {
    const { kind, ...data } = (await query(id, { from, to })) as KpiData;
    expect(kind).toBe('kpi');
    return data;
  };

  const chart = async (params: Parameters<typeof query>[1]) => {
    const data = (await query('load_times', params)) as TimeseriesData;
    expect(data.kind).toBe('timeseries');
    return data.series;
  };

  const timing = async (
    id: MetricId,
    params: Parameters<typeof query>[1],
  ): Promise<TimingData['rows']> => {
    const data = (await query(id, params)) as TimingData;
    expect(data.kind).toBe('timing');
    return data.rows;
  };

  beforeAll(async () => {
    const { databaseUrl: baseUrl } = await prepareIntegrationWorker();
    const databaseUrl = useSessionTimeZone(baseUrl);
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    rollup = await import('@/lib/analytics/rollup');
    metrics = await import('@/lib/analytics/metrics');
  });

  beforeEach(() => wipeAnalytics(prisma));

  afterAll(async () => {
    await wipeAnalytics(prisma);
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  describe('rollup', () => {
    const EVENTS: Ev[] = [
      load('2025-01-26T19:00:00Z', {
        page: 'product',
        site: 'main',
        device: 'mobile',
        ttfb: 0,
        fcp: 1200,
        lcp: 1201,
      }),
      load(
        '2025-01-27T05:00:00Z',
        {
          page: 'home',
          site: 'relay',
          device: 'mobile',
          ttfb: 100,
          fcp: 1201,
          lcp: 300_000,
          appStart: 3000,
        },
        'APP',
      ),
      load('2025-01-27T06:00:00Z', {
        page: 'product',
        site: 'main',
        device: 'desktop',
        fcp: 101,
      }),
      // Known time, unknown page and site, no device: totals and platform only.
      load('2025-01-27T07:00:00Z', { page: 'a|b', site: 'nope', fcp: 1200.5 }),
      // Nothing usable.
      load('2025-01-27T08:00:00Z', {
        page: 'product',
        site: 'main',
        device: 'mobile',
        ttfb: null,
        fcp: '1200',
        lcp: -5,
        appStart: 300_001,
        navMs: 50,
      }),
      { at: '2025-01-27T08:01:00Z', name: 'page_load', v: V.A },
      load('2025-01-27T08:02:00Z', 'fcp'),
      load('2025-01-27T08:03:00Z', ['fcp', 1]),
      load('2025-01-27T08:04:00Z', { fcp: { ms: 1 }, lcp: [1], ttfb: true }),

      // In-app navigations.
      view(
        '2025-01-27T09:00:00Z',
        {
          path: '/category/x',
          device: 'tablet',
          page: 'category',
          site: 'relay',
          navMs: 450,
        },
        'APP',
      ),
      view('2025-01-27T09:01:00Z', { path: '/x', navMs: 450, fcp: 10 }),
      view('2025-01-27T09:02:00Z', { path: '/', device: 'mobile' }),
      view('2025-01-27T09:03:00Z', undefined),

      // The first instant of the next day.
      load('2025-01-27T19:00:00Z', {
        page: 'home',
        site: 'main',
        device: 'mobile',
        fcp: 60_001,
      }),
    ];

    const D1_ROWS = {
      'load_ttfb||': 2,
      'load_ttfb|bucket|100': 2,
      'load_ttfb|page_bucket|product|100': 1,
      'load_ttfb|page_bucket|home|100': 1,
      'load_ttfb|platform_bucket|WEB|100': 1,
      'load_ttfb|platform_bucket|APP|100': 1,
      'load_ttfb|device_bucket|mobile|100': 2,
      'load_ttfb|site_bucket|main|100': 1,
      'load_ttfb|site_bucket|relay|100': 1,

      'load_fcp||': 4,
      'load_fcp|bucket|200': 1,
      'load_fcp|bucket|1200': 1,
      'load_fcp|bucket|1400': 2,
      'load_fcp|page_bucket|product|200': 1,
      'load_fcp|page_bucket|product|1200': 1,
      'load_fcp|page_bucket|home|1400': 1,
      'load_fcp|platform_bucket|WEB|200': 1,
      'load_fcp|platform_bucket|WEB|1200': 1,
      'load_fcp|platform_bucket|WEB|1400': 1,
      'load_fcp|platform_bucket|APP|1400': 1,
      'load_fcp|device_bucket|desktop|200': 1,
      'load_fcp|device_bucket|mobile|1200': 1,
      'load_fcp|device_bucket|mobile|1400': 1,
      'load_fcp|site_bucket|main|200': 1,
      'load_fcp|site_bucket|main|1200': 1,
      'load_fcp|site_bucket|relay|1400': 1,

      'load_lcp||': 2,
      'load_lcp|bucket|1400': 1,
      'load_lcp|bucket|300000': 1,
      'load_lcp|page_bucket|product|1400': 1,
      'load_lcp|page_bucket|home|300000': 1,
      'load_lcp|platform_bucket|WEB|1400': 1,
      'load_lcp|platform_bucket|APP|300000': 1,
      'load_lcp|device_bucket|mobile|1400': 1,
      'load_lcp|device_bucket|mobile|300000': 1,
      'load_lcp|site_bucket|main|1400': 1,
      'load_lcp|site_bucket|relay|300000': 1,

      'load_nav||': 2,
      'load_nav|bucket|500': 2,
      'load_nav|page_bucket|category|500': 1,
      'load_nav|platform_bucket|APP|500': 1,
      'load_nav|platform_bucket|WEB|500': 1,
      'load_nav|device_bucket|tablet|500': 1,
      'load_nav|site_bucket|relay|500': 1,

      'load_app_start||': 1,
      'load_app_start|bucket|3000': 1,
      'load_app_start|page_bucket|home|3000': 1,
      'load_app_start|platform_bucket|APP|3000': 1,
      'load_app_start|device_bucket|mobile|3000': 1,
      'load_app_start|site_bucket|relay|3000': 1,
    };

    const EMPTY_ROWS = Object.fromEntries(METRICS.map((m) => [`${m}||`, 0]));

    it('counts samples per bucket, in total and per dimension', async () => {
      await insertEvents(prisma, EVENTS);
      await rollup.rollupRange('2025-01-26', '2025-01-28', { now: NOW });
      expect(await loadRowsOf(D1)).toEqual(D1_ROWS);
      // The days either side: the midnight event is the 28th's.
      expect(await loadRowsOf('2025-01-26')).toEqual(EMPTY_ROWS);
      expect(await loadRowsOf('2025-01-28')).toMatchObject({
        'load_fcp||': 1,
        'load_fcp|bucket|300000': 1,
      });
    });

    it('puts every bound in its own bucket and the next ms in the next', async () => {
      const at = '2025-01-27T05:00:00Z';
      const props = { page: 'home', site: 'main', device: 'mobile' };
      await insertEvents(prisma, [
        ...LOAD_BUCKETS.map((ms) => load(at, { ...props, fcp: ms })),
        ...LOAD_BUCKETS.map((ms) => load(at, { ...props, ttfb: ms + 1 })),
      ]);
      await rollup.rollupDay(D1, { now: NOW });
      const rows = await loadRowsOf(D1);
      LOAD_BUCKETS.forEach((bound, i) => {
        expect(rows[`load_fcp|bucket|${bound}`], `${bound}`).toBe(1);
        // 101 is in '200', …; nothing lands in '100', and 300001 nowhere.
        expect(rows[`load_ttfb|bucket|${bound}`], `${bound} + 1`).toBe(
          i === 0 ? undefined : 1,
        );
      });
      expect(rows['load_fcp||']).toBe(LOAD_BUCKETS.length);
      expect(rows['load_ttfb||']).toBe(LOAD_BUCKETS.length - 1);
    });

    it('is idempotent and drops buckets that no longer have samples', async () => {
      await insertEvents(prisma, EVENTS);
      await store(D1, 'load_fcp', 'page_bucket', { 'cart|100': 9 });
      await rollup.rollupDay(D1, { now: NOW });
      await rollup.rollupDay(D1, { now: NOW });
      expect(await loadRowsOf(D1)).toEqual(D1_ROWS);
    });

    it('leaves a day whose raw events were pruned alone', async () => {
      const day = '2024-10-07';
      await insertEvents(prisma, [
        load('2024-10-07T05:00:00Z', {
          page: 'home',
          site: 'main',
          device: 'mobile',
          fcp: 900,
        }),
      ]);
      await rollup.rollupDay(day, { now: OLD_NOW });
      const before = await loadRowsOf(day);
      expect(before['load_fcp|bucket|900']).toBe(1);

      await prisma.analyticsEvent.deleteMany({});
      await rollup.rollupDay(day, { now: NOW });
      expect(await loadRowsOf(day)).toEqual(before);
      expect(await kpi('kpi_load_fcp', day, day)).toEqual({
        value: 875,
        previous: null,
      });
    });
  });

  describe('widgets', () => {
    const WEEK = { from: '2025-01-27', to: '2025-02-02' };

    beforeEach(async () => {
      const web = { page: 'product', site: 'main', device: 'mobile' };
      const app = { page: 'home', site: 'relay', device: 'tablet' };
      await insertEvents(prisma, [
        // The week before.
        ...times(4, load('2025-01-20T05:00:00Z', { ...web, fcp: 500 })),
        // Monday: nine fast loads, four in-app navigations.
        ...times(
          9,
          load('2025-01-27T05:00:00Z', { ...web, fcp: 90, lcp: 150 }),
        ),
        ...times(
          4,
          view('2025-01-27T06:00:00Z', {
            path: '/cart',
            page: 'cart',
            site: 'main',
            device: 'mobile',
            navMs: 300,
          }),
        ),
        // Tuesday: three slow ones.
        ...times(
          3,
          load(
            '2025-01-28T05:00:00Z',
            { ...app, ttfb: 1000, fcp: 5000 },
            'APP',
          ),
        ),
        // The Monday after.
        load('2025-02-03T05:00:00Z', { ...web, fcp: 700 }),
      ]);
      await rollup.rollupRange('2025-01-13', '2025-02-05', { now: NOW });
    });

    it('compares the percentile of the range with the range before', async () => {
      expect(await kpi('kpi_load_fcp', WEEK.from, WEEK.to)).toEqual({
        value: 100,
        previous: 475,
      });
      expect(await kpi('kpi_load_ttfb', WEEK.from, WEEK.to)).toEqual({
        value: 975,
        previous: null,
      });
      expect(await kpi('kpi_load_lcp', WEEK.from, WEEK.to)).toEqual({
        value: 175,
        previous: null,
      });
      expect(await kpi('kpi_load_nav', WEEK.from, WEEK.to)).toEqual({
        value: 275,
        previous: null,
      });
    });

    it('is null, not 0, where nothing was measured', async () => {
      expect(await kpi('kpi_app_start', WEEK.from, WEEK.to)).toEqual({
        value: null,
        previous: null,
      });
      // Nothing in the range, something before it.
      expect(await kpi('kpi_load_fcp', '2025-01-29', '2025-01-30')).toEqual({
        value: null,
        previous: 100,
      });
      const empty = { from: '2025-01-13', to: '2025-01-14' };
      expect(await chart(empty)).toEqual([]);
      expect(await timing('load_by_page', empty)).toEqual([]);
      // Days that were never rolled up.
      const unknown = { from: '2023-01-01', to: '2023-01-31' };
      expect(await kpi('kpi_load_fcp', unknown.from, unknown.to)).toEqual({
        value: null,
        previous: null,
      });
      expect(await chart(unknown)).toEqual([]);
    });

    it('compares whole days for a range ending today', async () => {
      // 20:00 local on the 4th; NOW is 12:00 local on the 5th.
      await insertEvents(prisma, [
        load('2025-02-04T15:00:00Z', { fcp: 4000 }),
        load('2025-02-05T03:00:00Z', { fcp: 2000 }),
      ]);
      await rollup.rollupRange('2025-02-04', '2025-02-05', { now: NOW });
      expect(await kpi('kpi_load_fcp', '2025-02-05', '2025-02-05')).toEqual({
        value: 1950,
        previous: 3875,
      });
    });

    it('draws a line per measured metric, with gaps', async () => {
      const series = await chart({ from: '2025-01-27', to: '2025-01-29' });
      const line = (key: string, labelKey: string, values: unknown[]) => ({
        key,
        labelKey,
        points: values.map((value, i) => ({
          period: `2025-01-${27 + i}`,
          value,
        })),
      });
      // No app starts: no line.
      expect(series).toEqual([
        line('ttfb', 'analyticsLoadTtfb', [null, 975, null]),
        line('fcp', 'analyticsLoadFcp', [75, 4750, null]),
        line('lcp', 'analyticsLoadLcp', [175, null, null]),
        line('nav', 'analyticsLoadNav', [275, null, null]),
      ]);
    });

    it('takes a week from its summed buckets, not its daily values', async () => {
      const fcpOf = async (params: Parameters<typeof query>[1]) =>
        (await chart(params)).find((s) => s.key === 'fcp')!.points;

      // Daily values are 75 and 4750, but 9 of the week's 12 loads were fast.
      expect(await fcpOf({ ...WEEK, granularity: 'week' })).toEqual([
        { period: '2025-01-27', value: 100 },
      ]);
      // Without its Monday the week is only the slow day.
      expect(
        await fcpOf({
          from: '2025-01-28',
          to: '2025-02-03',
          granularity: 'week',
        }),
      ).toEqual([
        { period: '2025-01-27', value: 4750, partial: { days: 6, of: 7 } },
        { period: '2025-02-03', value: 675, partial: { days: 1, of: 7 } },
      ]);
      expect(
        await fcpOf({
          from: '2025-01-20',
          to: '2025-02-03',
          granularity: 'month',
        }),
      ).toEqual([
        { period: '2025-01-01', value: 475, partial: { days: 12, of: 31 } },
        { period: '2025-02-01', value: 675, partial: { days: 3, of: 28 } },
      ]);
    });

    it('breaks load times down, slowest first content first', async () => {
      type Times = Omit<TimingData['rows'][number], 'key'>;
      const slow: Times = {
        loads: 3,
        ttfb: 975,
        fcp: 4750,
        lcp: null,
        nav: null,
      };
      const fast: Times = {
        loads: 9,
        ttfb: null,
        fcp: 75,
        lcp: 175,
        nav: null,
      };
      expect(await timing('load_by_page', WEEK)).toEqual([
        { key: 'home', ...slow },
        { key: 'product', ...fast },
        // Only reached by in-app navigation.
        { key: 'cart', loads: 0, ttfb: null, fcp: null, lcp: null, nav: 275 },
      ]);
      expect(await timing('load_by_platform', WEEK)).toEqual([
        { key: 'APP', ...slow },
        { key: 'WEB', ...fast, nav: 275 },
      ]);
      expect(await timing('load_by_device', WEEK)).toEqual([
        { key: 'tablet', ...slow },
        { key: 'mobile', ...fast, nav: 275 },
      ]);
      expect(await timing('load_by_site', WEEK)).toEqual([
        { key: 'relay', ...slow },
        { key: 'main', ...fast, nav: 275 },
      ]);
    });

    it('ignores stored buckets it does not know', async () => {
      await store(D1, 'load_fcp', 'bucket', { 1234: 1000, junk: 1000 });
      await store(D1, 'load_fcp', 'page_bucket', {
        'product|1234': 1000,
        'sale|1234': 1000,
        junk: 1000,
      });
      expect(await kpi('kpi_load_fcp', D1, D1)).toMatchObject({ value: 75 });
      const rows = await timing('load_by_page', { from: D1, to: D1 });
      expect(rows.map((r) => [r.key, r.loads, r.fcp])).toEqual([
        ['product', 9, 75],
        ['cart', 0, null],
      ]);
    });

    it('answers every load widget of a request with two queries', async () => {
      const dbClient = (await import('@/lib/dbClient')).default;
      const spy = vi.spyOn(dbClient, '$queryRaw');
      try {
        const ctx = metrics.createQueryContext(NOW);
        const params: MetricQueryParams = {
          ...WEEK,
          granularity: 'day',
          limit: 10,
          locale: 'en',
        };
        const shared = await Promise.all(
          LOAD_WIDGETS.map((id) => metrics.queryWidget(id, params, { ctx })),
        );
        expect(spy).toHaveBeenCalledTimes(2);
        // Same answers as each widget gives alone.
        expect(shared).toEqual(
          await Promise.all(LOAD_WIDGETS.map((id) => query(id, params))),
        );
      } finally {
        spy.mockRestore();
      }
    });
  });

  it('breaks ties by loads, then name, and never cuts the list', async () => {
    const day = '2024-05-01';
    await store(
      day,
      'load_fcp',
      'page_bucket',
      Object.fromEntries(
        PAGE_TYPES.map((page) => [`${page}|500`, page === 'sale' ? 8 : 4]),
      ),
    );
    const rows = await timing('load_by_page', { from: day, to: day, limit: 1 });
    expect(rows.map((r) => r.key)).toEqual([
      'sale',
      ...PAGE_TYPES.filter((page) => page !== 'sale').sort(),
    ]);
  });

  it('agrees with the exact percentiles of realistic events', async () => {
    const seedNow = new Date('2025-02-04T18:59:00Z');
    const days = [
      ...generateSeed(
        {
          products: [
            {
              id: V.X,
              slug: 'p',
              name: 'Phone',
              categoryId: V.Y,
              priceTmt: 100,
              outOfStock: false,
            },
          ],
          categories: [{ id: V.Y, slug: 'c', parentId: null }],
          users: [],
        },
        { days: 3, visitorsPerDay: 400, seed: 3, now: seedNow, orders: false },
      ),
    ];
    await prisma.analyticsEvent.createMany({
      data: days
        .flatMap((d) => d.events)
        .map((e) => ({ ...e, props: (e.props ?? undefined) as never })),
    });
    const from = days[0].day;
    const to = days[2].day;
    await rollup.rollupRange(from, to, { now: NOW });

    const sources = [
      ['kpi_load_ttfb', 'load_ttfb', 'page_load', 'ttfb'],
      ['kpi_load_fcp', 'load_fcp', 'page_load', 'fcp'],
      ['kpi_load_lcp', 'load_lcp', 'page_load', 'lcp'],
      ['kpi_load_nav', 'load_nav', 'page_view', 'navMs'],
      ['kpi_app_start', 'load_app_start', 'page_load', 'appStart'],
    ] as const;
    for (const [widget, metric, name, prop] of sources) {
      // eslint-disable-next-line no-await-in-loop
      const [raw] = await prisma.$queryRaw<{ exact: number; n: bigint }[]>`
        SELECT percentile_cont(0.75) WITHIN GROUP (ORDER BY ("props"->>${prop})::int) AS exact,
               count(*) AS n
        FROM "AnalyticsEvent"
        WHERE "name" = ${name} AND "props"->>${prop} IS NOT NULL`;
      expect(Number(raw.n), metric).toBeGreaterThan(50);
      // eslint-disable-next-line no-await-in-loop
      const stored = await prisma.analyticsDaily.groupBy({
        by: ['dimension'],
        where: { metric },
        _sum: { value: true },
      });
      // Every sample is in the total and once in each breakdown.
      expect(stored).toHaveLength(6);
      stored.forEach((r) => expect(r._sum.value, r.dimension).toBe(raw.n));

      // eslint-disable-next-line no-await-in-loop
      const { value } = await kpi(widget, from, to);
      expect(Math.abs(value! - raw.exact) / raw.exact, metric).toBeLessThan(
        0.08,
      );
    }
  });
});
