import { Prisma } from '@prisma/client';

import dbClient from '@/lib/dbClient';

import { events } from '../events';
import {
  LOAD_BUCKETS,
  LOAD_PERCENTILE,
  LOAD_SITES,
  MAX_LOAD_MS,
  PAGE_TYPES,
} from '../loadTimes';
import { dayFromDb, previousRange, sqlDate } from '../time';
import { SERIES_LABEL_KEYS } from './catalog';
import { memoize, toPoints, type WidgetQueryParams } from './sql';
import { DIM, eventsWhere, STORED, type DailyRollup } from './stored';
import type { KpiData, TimingData, TimingRow } from './types';
import type { WidgetGroup } from './widget';

/**
 * Load times: how long pages take, as 75th percentiles in ms.
 * Widgets: kpi_load_*, kpi_app_start, load_times, load_by_*.
 *
 * Percentiles can't be combined across days, so the rollup stores how many
 * samples fell into each LOAD_BUCKETS range; every widget sums those counts
 * over its days and reads the percentile from the sums (bucketPercentile).
 *
 * Everything comes from the stored rows, for ranges ending today too. The
 * other KPIs count today live and cut the previous range at the same time of
 * day, because half a day has half the page views. A percentile isn't skewed
 * like that by a half-finished day, so it needs neither; it can be up to 10
 * minutes (one rollup) behind.
 */

const LOAD_METRICS = [
  STORED.loadTtfb,
  STORED.loadFcp,
  STORED.loadLcp,
  STORED.loadNav,
  STORED.loadAppStart,
] as const;
type LoadMetric = (typeof LOAD_METRICS)[number];

/** Which event and prop each metric's samples come from. */
const SAMPLE_SOURCE: Record<
  LoadMetric,
  { event: 'page_load' | 'page_view'; prop: string }
> = {
  [STORED.loadTtfb]: { event: 'page_load', prop: 'ttfb' },
  [STORED.loadFcp]: { event: 'page_load', prop: 'fcp' },
  [STORED.loadLcp]: { event: 'page_load', prop: 'lcp' },
  [STORED.loadNav]: { event: 'page_view', prop: 'navMs' },
  [STORED.loadAppStart]: { event: 'page_load', prop: 'appStart' },
};

type BreakdownDimension =
  | typeof DIM.pageBucket
  | typeof DIM.platformBucket
  | typeof DIM.deviceBucket
  | typeof DIM.siteBucket;

const BREAKDOWN_DIMENSIONS: readonly BreakdownDimension[] = [
  DIM.pageBucket,
  DIM.platformBucket,
  DIM.deviceBucket,
  DIM.siteBucket,
];

/** The metrics stored per dimension: all but app starts. */
const BREAKDOWN_METRICS = LOAD_METRICS.filter(
  (metric) => metric !== STORED.loadAppStart,
);

/** Between the value and the bucket in a breakdown's `dimensionValue`. */
const SEPARATOR = '|';

// ---------------------------------------------------------------------------
// Rollup
// ---------------------------------------------------------------------------

/**
 * A prop that must be one of `values`, else NULL. Ingestion checks this
 * already; here it guards rows that are kept forever.
 */
const knownProp = (prop: string, values: readonly string[]): Prisma.Sql =>
  Prisma.sql`CASE WHEN "props"->>${prop} IN (${Prisma.join([...values])}) THEN "props"->>${prop} END`;

/**
 * All five metrics' rows for a day, in one statement: this runs every 10
 * minutes for today, so the day's events are read once and grouped in memory.
 *
 * - `samples` has one row per measured time. A prop that is missing, not a
 *   number or out of range is no sample. The CASE matters: Postgres may
 *   evaluate a WHERE in any order, but never casts what a CASE rules out.
 * - `width_bucket(x, bounds)` counts the bounds ≤ x. The buckets include
 *   their upper bound, so it is asked about the whole ms just below: 1200
 *   lands in '1200', 1200.5 and 1201 in '1400', 0 in '100'.
 * - Each grouping set but the first has one dimension column; the others are
 *   NULL there, and concat_ws skips them. A sample without a (known) value
 *   for the dimension counts in the totals only.
 * - App starts get no breakdown rows: no widget reads them.
 */
function loadTimesInsert(day: string): Prisma.Sql {
  const bounds = Prisma.sql`ARRAY[${Prisma.join([...LOAD_BUCKETS])}]::int[]`;
  const sources = LOAD_METRICS.map((metric) => {
    const { event, prop } = SAMPLE_SOURCE[metric];
    return Prisma.sql`(${metric}, ${event}, ${prop})`;
  });
  return Prisma.sql`
    INSERT INTO "AnalyticsDaily" ("day", "metric", "dimension", "dimensionValue", "value")
    WITH sources (metric, event, prop) AS (VALUES ${Prisma.join(sources)}),
    measured AS (
      SELECT "name" AS event, "props" AS props,
             "platform"::text AS platform,
             ${knownProp('page', PAGE_TYPES)} AS page,
             ${knownProp('device', events.page_load.shape.device.options)} AS device,
             ${knownProp('site', LOAD_SITES)} AS site
      FROM "AnalyticsEvent"
      WHERE ${eventsWhere(day, day, ['page_load', 'page_view'])}
    ),
    samples AS MATERIALIZED (
      SELECT t.metric, t.page, t.platform, t.device, t.site,
             (${bounds})[width_bucket(ceil(t.ms)::int - 1, ${bounds}) + 1]::text AS bucket
      FROM (
        SELECT s.metric, m.page, m.platform, m.device, m.site,
               CASE WHEN jsonb_typeof(m.props->s.prop) = 'number'
                    THEN CASE WHEN (m.props->>s.prop)::numeric BETWEEN 0 AND ${MAX_LOAD_MS}::int
                              THEN (m.props->>s.prop)::numeric END
               END AS ms
        FROM measured m JOIN sources s ON s.event = m.event
      ) AS t
      WHERE t.ms IS NOT NULL
    )
    SELECT ${sqlDate(day)}, s.metric, ${DIM.total}, '', count(samples.metric)::bigint
    FROM sources s LEFT JOIN samples ON samples.metric = s.metric
    GROUP BY s.metric
    UNION ALL
    SELECT ${sqlDate(day)}, metric,
           CASE GROUPING(page, platform, device, site)
             WHEN 7 THEN ${DIM.pageBucket}
             WHEN 11 THEN ${DIM.platformBucket}
             WHEN 13 THEN ${DIM.deviceBucket}
             WHEN 14 THEN ${DIM.siteBucket}
             ELSE ${DIM.bucket}
           END,
           concat_ws(${SEPARATOR}, page, platform, device, site, bucket),
           count(*)::bigint
    FROM samples
    GROUP BY GROUPING SETS (
      (metric, bucket),
      (metric, bucket, page),
      (metric, bucket, platform),
      (metric, bucket, device),
      (metric, bucket, site)
    )
    HAVING GROUPING(page, platform, device, site) = 15
        OR (metric <> ${STORED.loadAppStart}
            AND num_nonnulls(page, platform, device, site) = 1)
    ON CONFLICT ("metric", "day", "dimension", "dimensionValue")
    DO UPDATE SET "value" = EXCLUDED."value"`;
}

export const performanceRollups: DailyRollup[] = [
  {
    metrics: LOAD_METRICS,
    reads: ['events'],
    build: (day) => [loadTimesInsert(day)],
  },
];

// ---------------------------------------------------------------------------
// Percentile
// ---------------------------------------------------------------------------

/** Samples per LOAD_BUCKETS upper bound. */
export type BucketCounts = Map<number, number>;

/**
 * The `percentile` (0–1) of the samples counted in `counts`, in whole ms, or
 * null without samples. The samples of a bucket are taken as spread evenly
 * over it, so the result is off by less than the width of the bucket it falls
 * in. Counts under anything but a LOAD_BUCKETS bound are ignored.
 */
export function bucketPercentile(
  counts: ReadonlyMap<number, number>,
  percentile: number = LOAD_PERCENTILE,
): number | null {
  const buckets = LOAD_BUCKETS.map((upper, i) => ({
    lower: i === 0 ? 0 : LOAD_BUCKETS[i - 1],
    upper,
    count: counts.get(upper) ?? 0,
  })).filter((bucket) => bucket.count > 0);
  if (buckets.length === 0) return null;

  const rank = percentile * buckets.reduce((sum, b) => sum + b.count, 0);
  let below = 0;
  const hit =
    buckets.find((bucket) => {
      if (below + bucket.count >= rank) return true;
      below += bucket.count;
      return false;
    }) ?? buckets[buckets.length - 1];
  // Never past the bucket, should rounding leave the rank above every count.
  const share = Math.min(1, (rank - below) / hit.count);
  return Math.round(hit.lower + share * (hit.upper - hit.lower));
}

const addCount = (counts: BucketCounts, bucket: string, value: bigint) => {
  const upper = Number(bucket);
  counts.set(upper, (counts.get(upper) ?? 0) + Number(value));
};

/** The entry of `key`, created on first use. */
function entryOf<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) {
    value = create();
    map.set(key, value);
  }
  return value;
}

// ---------------------------------------------------------------------------
// Reads: two per dashboard request, shared through its context
// ---------------------------------------------------------------------------

interface MetricTotals {
  /** Over `from`..`to`. */
  current: BucketCounts;
  /** Over previousRange(from, to). */
  previous: BucketCounts;
  /** Per day, week or month of `from`..`to`, by its first day. */
  periods: Map<string, BucketCounts>;
}

/** Bucket counts of every metric: all the KPIs and the chart need. */
function loadTotals({
  from,
  to,
  granularity,
  ctx,
}: WidgetQueryParams): Promise<Map<LoadMetric, MetricTotals>> {
  return memoize(ctx, ['loadTotals', from, to, granularity], async () => {
    const previous = previousRange(from, to);
    const rows = await dbClient.$queryRaw<
      {
        metric: LoadMetric;
        period: Date | string | null;
        bucket: string;
        total: bigint;
      }[]
    >`
      SELECT "metric" AS metric,
             CASE WHEN "day" >= ${sqlDate(from)}
                  THEN date_trunc(${granularity}, "day"::timestamp)::date
             END AS period,
             "dimensionValue" AS bucket,
             sum("value")::bigint AS total
      FROM "AnalyticsDaily"
      WHERE "metric" IN (${Prisma.join([...LOAD_METRICS])})
        AND "day" BETWEEN ${sqlDate(previous.from)} AND ${sqlDate(to)}
        AND "dimension" = ${DIM.bucket}
      GROUP BY 1, 2, 3`;

    const totals = new Map<LoadMetric, MetricTotals>();
    rows.forEach(({ metric, period, bucket, total }) => {
      const entry = entryOf(totals, metric, () => ({
        current: new Map(),
        previous: new Map(),
        periods: new Map(),
      }));
      if (period === null) {
        addCount(entry.previous, bucket, total);
        return;
      }
      addCount(entry.current, bucket, total);
      addCount(
        entryOf(entry.periods, dayFromDb(period), () => new Map()),
        bucket,
        total,
      );
    });
    return totals;
  });
}

type ValueCounts = Map<string, Map<LoadMetric, BucketCounts>>;

/** Bucket counts per value of every breakdown dimension over `from`..`to`. */
function loadBreakdowns({
  from,
  to,
  ctx,
}: WidgetQueryParams): Promise<Map<BreakdownDimension, ValueCounts>> {
  return memoize(ctx, ['loadBreakdowns', from, to], async () => {
    // Days as an array: with BETWEEN, a long range is planned as a disk sort.
    const rows = await dbClient.$queryRaw<
      {
        metric: LoadMetric;
        dimension: BreakdownDimension;
        value: string;
        total: bigint;
      }[]
    >`
      SELECT "metric" AS metric, "dimension" AS dimension,
             "dimensionValue" AS value, sum("value")::bigint AS total
      FROM "AnalyticsDaily"
      WHERE "metric" IN (${Prisma.join([...BREAKDOWN_METRICS])})
        AND "day" = ANY(ARRAY(SELECT generate_series(${sqlDate(from)}::timestamp, ${sqlDate(to)}::timestamp, interval '1 day')))
        AND "dimension" IN (${Prisma.join([...BREAKDOWN_DIMENSIONS])})
      GROUP BY 1, 2, 3`;

    const breakdowns = new Map<BreakdownDimension, ValueCounts>();
    rows.forEach(({ metric, dimension, value, total }) => {
      const at = value.lastIndexOf(SEPARATOR);
      if (at < 0) return;
      const byValue = entryOf(breakdowns, dimension, () => new Map());
      const byMetric = entryOf(byValue, value.slice(0, at), () => new Map());
      addCount(
        entryOf(byMetric, metric, () => new Map()),
        value.slice(at + SEPARATOR.length),
        total,
      );
    });
    return breakdowns;
  });
}

// ---------------------------------------------------------------------------
// Widgets
// ---------------------------------------------------------------------------

const percentileOf = (counts: BucketCounts | undefined): number | null =>
  counts ? bucketPercentile(counts) : null;

const loadKpi =
  (metric: LoadMetric) =>
  async (params: WidgetQueryParams): Promise<KpiData> => {
    const totals = (await loadTotals(params)).get(metric);
    return {
      kind: 'kpi',
      value: percentileOf(totals?.current),
      previous: percentileOf(totals?.previous),
    };
  };

const SERIES: readonly { key: string; metric: LoadMetric; labelKey: string }[] =
  [
    {
      key: 'ttfb',
      metric: STORED.loadTtfb,
      labelKey: SERIES_LABEL_KEYS.loadTtfb,
    },
    { key: 'fcp', metric: STORED.loadFcp, labelKey: SERIES_LABEL_KEYS.loadFcp },
    { key: 'lcp', metric: STORED.loadLcp, labelKey: SERIES_LABEL_KEYS.loadLcp },
    { key: 'nav', metric: STORED.loadNav, labelKey: SERIES_LABEL_KEYS.loadNav },
    {
      key: 'app_start',
      metric: STORED.loadAppStart,
      labelKey: SERIES_LABEL_KEYS.appStart,
    },
  ];

/** Each period's percentile, from the sum of its days' buckets. */
function periodPercentiles(
  periods: Map<string, BucketCounts> | undefined,
): Map<string, number> {
  const values = new Map<string, number>();
  periods?.forEach((counts, period) => {
    const value = bucketPercentile(counts);
    if (value !== null) values.set(period, value);
  });
  return values;
}

/** Slowest first content first, rows without one last. */
function compareRows(a: TimingRow, b: TimingRow): number {
  if (a.fcp !== b.fcp) {
    if (a.fcp === null) return 1;
    if (b.fcp === null) return -1;
    return b.fcp - a.fcp;
  }
  return b.loads - a.loads || a.key.localeCompare(b.key);
}

/**
 * One row per value that has any timing. Not cut to `limit`: these are short,
 * closed lists (at most the PAGE_TYPES).
 */
const timing =
  (dimension: BreakdownDimension) =>
  async (params: WidgetQueryParams): Promise<TimingData> => {
    const byValue: ValueCounts =
      (await loadBreakdowns(params)).get(dimension) ?? new Map();
    const rows = [...byValue].map(([key, byMetric]): TimingRow => {
      const fcp = byMetric.get(STORED.loadFcp);
      return {
        key,
        loads: LOAD_BUCKETS.reduce(
          (sum, bucket) => sum + (fcp?.get(bucket) ?? 0),
          0,
        ),
        ttfb: percentileOf(byMetric.get(STORED.loadTtfb)),
        fcp: percentileOf(fcp),
        lcp: percentileOf(byMetric.get(STORED.loadLcp)),
        nav: percentileOf(byMetric.get(STORED.loadNav)),
      };
    });
    return {
      kind: 'timing',
      rows: rows
        .filter((r) => [r.ttfb, r.fcp, r.lcp, r.nav].some((ms) => ms !== null))
        .sort(compareRows),
    };
  };

export const performanceWidgets = {
  kpi_load_lcp: loadKpi(STORED.loadLcp),
  kpi_load_fcp: loadKpi(STORED.loadFcp),
  kpi_load_ttfb: loadKpi(STORED.loadTtfb),
  kpi_load_nav: loadKpi(STORED.loadNav),
  kpi_app_start: loadKpi(STORED.loadAppStart),

  load_times: async (params) => {
    const { from, to, granularity } = params;
    const totals = await loadTotals(params);
    return {
      kind: 'timeseries',
      series: SERIES.flatMap(({ key, metric, labelKey }) => {
        const values = periodPercentiles(totals.get(metric)?.periods);
        if (values.size === 0) return [];
        return [
          {
            key,
            labelKey,
            points: toPoints(values, from, to, granularity, null),
          },
        ];
      }),
    };
  },

  load_by_page: timing(DIM.pageBucket),
  load_by_platform: timing(DIM.platformBucket),
  load_by_device: timing(DIM.deviceBucket),
  load_by_site: timing(DIM.siteBucket),
} satisfies WidgetGroup;
