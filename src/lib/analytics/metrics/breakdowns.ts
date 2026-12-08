import { Prisma } from '@prisma/client';

import dbClient from '@/lib/dbClient';

import {
  plainRows,
  storedOnlyTo,
  sumDailyBy,
  type WidgetQueryParams,
} from './sql';
import {
  DIM,
  eventsWhere,
  insertDaily,
  NORMALISED_REFERRER_SQL,
  STORED,
  UNKNOWN_DEVICE,
  type DailyRollup,
  type StoredMetric,
} from './stored';
import type { BreakdownData, BreakdownRow } from './types';
import type { WidgetGroup } from './widget';

/**
 * Breakdowns. `key` is the raw value; the dashboard translates.
 * - by_platform / by_locale / by_device: for each platform ('WEB' / 'APP'),
 *   locale code, or device ('mobile' / 'tablet' / 'desktop', or 'unknown'
 *   when the tracker sent none), the visitors, sessions and page views of
 *   the page_view events that had it. All three come from page views, so a
 *   row's columns describe the same activity. A visitor seen with two values
 *   (switched language, used both web and app) is in both rows, so a
 *   column's visitors can add up to more than the visitors KPI.
 * - top_referrers: page views that arrived from an external referrer, per
 *   host (lower-cased, leading 'www.' dropped).
 */

export type BreakdownDimension =
  | typeof DIM.platform
  | typeof DIM.locale
  | typeof DIM.device;

/** The value of each breakdown dimension, read from a raw page_view event. */
const DIMENSION_SQL: Record<BreakdownDimension, Prisma.Sql> = {
  [DIM.platform]: Prisma.sql`"platform"::text`,
  [DIM.locale]: Prisma.sql`"locale"`,
  [DIM.device]: Prisma.sql`COALESCE(NULLIF("props"->>'device', ''), ${UNKNOWN_DEVICE})`,
};

const BREAKDOWN_DIMENSIONS = Object.keys(DIMENSION_SQL) as BreakdownDimension[];

/**
 * A day's distinct `column` values over its page_view events: the total
 * (always written, 0 when empty) and per value of each breakdown dimension.
 */
function pageviewUniques(
  day: string,
  column: 'visitorId' | 'sessionId',
): Prisma.Sql {
  const where = eventsWhere(day, day, ['page_view']);
  const distinct = Prisma.sql`count(DISTINCT ${Prisma.raw(`"${column}"`)})::bigint`;
  return Prisma.sql`
    SELECT ${DIM.total} AS dimension, '' AS dimension_value, ${distinct} AS value
    FROM "AnalyticsEvent" WHERE ${where}
    ${Prisma.join(
      BREAKDOWN_DIMENSIONS.map(
        (dimension) => Prisma.sql`
          UNION ALL
          SELECT ${dimension}, ${DIMENSION_SQL[dimension]}, ${distinct}
          FROM "AnalyticsEvent" WHERE ${where} GROUP BY 2`,
      ),
      '',
    )}`;
}

/**
 * Daily visitors and sessions per breakdown value. Only read for days the
 * raw events no longer cover: inside the raw window the breakdowns count
 * exactly from raw events (see breakdownRows).
 */
export const pageviewUniquesRollup: DailyRollup = {
  metrics: [STORED.pageviewVisitors, STORED.pageviewSessions],
  reads: ['events'],
  build: (day) => [
    insertDaily(
      day,
      STORED.pageviewVisitors,
      pageviewUniques(day, 'visitorId'),
    ),
    insertDaily(
      day,
      STORED.pageviewSessions,
      pageviewUniques(day, 'sessionId'),
    ),
  ],
};

export const breakdownsRollups: DailyRollup[] = [
  pageviewUniquesRollup,
  {
    metrics: [STORED.referrers],
    reads: ['events'],
    build: (day) => [
      insertDaily(
        day,
        STORED.referrers,
        Prisma.sql`
          SELECT ${DIM.host} AS dimension, host AS dimension_value, count(*)::bigint AS value
          FROM (
            SELECT ${NORMALISED_REFERRER_SQL} AS host
            FROM "AnalyticsEvent"
            WHERE ${eventsWhere(day, day, ['page_view'])}
          ) AS r
          WHERE host IS NOT NULL AND host <> ''
          GROUP BY host`,
      ),
    ],
  },
];

/** Visitors, sessions and page views per value, from raw page_view events. */
async function rawCountsBy(
  dimension: BreakdownDimension,
  from: string,
  to: string,
): Promise<BreakdownRow[]> {
  const rows = await dbClient.$queryRaw<
    { key: string; visitors: bigint; sessions: bigint; pageviews: bigint }[]
  >`
    SELECT ${DIMENSION_SQL[dimension]} AS key,
           count(DISTINCT "visitorId")::bigint AS visitors,
           count(DISTINCT "sessionId")::bigint AS sessions,
           count(*)::bigint AS pageviews
    FROM "AnalyticsEvent"
    WHERE ${eventsWhere(from, to, ['page_view'])}
    GROUP BY 1`;
  return rows.map((r) => ({
    key: r.key,
    visitors: Number(r.visitors),
    sessions: Number(r.sessions),
    pageviews: Number(r.pageviews),
  }));
}

/**
 * Rows of a breakdown over `from`..`to`, most visitors first, at most
 * `limit`.
 *
 * The days inside the raw window are counted exactly from raw events. The
 * days before it add their stored daily rows: exact for page views, an upper
 * bound for visitors and sessions (someone back on another day counts
 * again). That is the split the visitors and sessions KPIs make.
 */
export async function breakdownRows(
  dimension: BreakdownDimension,
  { from, to, limit, ctx }: WidgetQueryParams,
): Promise<BreakdownRow[]> {
  const hasOld = from < ctx.rawFrom;
  const oldTo = storedOnlyTo(to, ctx);
  const stored = (metric: StoredMetric) =>
    hasOld ? sumDailyBy(metric, dimension, from, oldTo) : Promise.resolve([]);
  const [recent, oldVisitors, oldSessions, oldPageviews] = await Promise.all([
    to >= ctx.rawFrom
      ? rawCountsBy(dimension, hasOld ? ctx.rawFrom : from, to)
      : Promise.resolve([]),
    stored(STORED.pageviewVisitors),
    stored(STORED.pageviewSessions),
    stored(STORED.pageviews),
  ]);

  const byKey = new Map<string, BreakdownRow>();
  const rowOf = (key: string): BreakdownRow => {
    let row = byKey.get(key);
    if (!row) {
      row = { key, visitors: 0, sessions: 0, pageviews: 0 };
      byKey.set(key, row);
    }
    return row;
  };
  recent.forEach((r) => {
    const row = rowOf(r.key);
    row.visitors += r.visitors;
    row.sessions += r.sessions;
    row.pageviews += r.pageviews;
  });
  oldVisitors.forEach(({ key, value }) => {
    rowOf(key).visitors += value;
  });
  oldSessions.forEach(({ key, value }) => {
    rowOf(key).sessions += value;
  });
  oldPageviews.forEach(({ key, value }) => {
    rowOf(key).pageviews += value;
  });

  return [...byKey.values()]
    .sort(
      (a, b) =>
        b.visitors - a.visitors ||
        b.pageviews - a.pageviews ||
        a.key.localeCompare(b.key),
    )
    .slice(0, limit);
}

const breakdown =
  (dimension: BreakdownDimension) =>
  async (params: WidgetQueryParams): Promise<BreakdownData> => ({
    kind: 'breakdown',
    rows: await breakdownRows(dimension, params),
  });

export const breakdownsWidgets = {
  by_platform: breakdown(DIM.platform),
  by_locale: breakdown(DIM.locale),
  by_device: breakdown(DIM.device),
  top_referrers: async ({ from, to, limit }) => ({
    kind: 'topN',
    rows: plainRows(
      await sumDailyBy(STORED.referrers, DIM.host, from, to, limit),
    ),
  }),
} satisfies WidgetGroup;
