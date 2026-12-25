import type {
  Granularity,
  MetricUnit,
  TimeseriesData,
} from '@/lib/analytics/metrics/types';
import { fontClassName, muted } from '@/styles/theme';
import { Box, Skeleton, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';

import { useAnalyticsLabel, WidgetMessage } from './WidgetCard';
import {
  formatDay,
  formatPeriod,
  formatTick,
  formatValue,
  periodContaining,
  periodSpan,
} from './format';

const CHART_HEIGHT = 240;

// The chart library decides which labels fit by measuring them in the page's
// font but draws them in its own wider one, so they ran into each other.
const TICK_LABEL_STYLE = { fontSize: 12, fontFamily: 'inherit' } as const;

// The chart library only ever loads on this admin page, in the browser.
const LineChart = dynamic(() => import('./PartialLineChart'), {
  ssr: false,
  loading: () => <Skeleton variant="rounded" height={CHART_HEIGHT} />,
});

export const SERIES_COLORS = [
  '#20166E',
  '#E41E2B',
  '#1F9A5A',
  '#E08A00',
  '#0E7DC2',
  '#8B5CF6',
];

type Props = {
  unit: MetricUnit;
  granularity: Granularity;
  data: TimeseriesData;
  locale: string | undefined;
  /** Today (Ashgabat), to flag a last period that isn't over yet. */
  today?: string;
  /**
   * The chart's title (for its spoken summary) and the selected range, which
   * the first and last week or month may only partly cover.
   */
  title: string;
  from: string;
  to: string;
  /** Plot height in px; the Overview draws a taller one next to its list. */
  height?: number;
};

/**
 * Every period any series has, sorted. A series without a value there counts
 * 0, except a time ('ms'): nothing measured isn't 0 seconds, so it stays null
 * and the line has a gap.
 */
export function alignSeries(
  data: TimeseriesData,
  unit: MetricUnit,
): {
  periods: string[];
  values: (number | null)[][];
} {
  const missing = unit === 'ms' ? null : 0;
  const periods = [
    ...new Set(data.series.flatMap((s) => s.points.map((p) => p.period))),
  ].sort();
  const values = data.series.map((s) => {
    const byPeriod = new Map(s.points.map((p) => [p.period, p.value]));
    return periods.map((period) => byPeriod.get(period) ?? missing);
  });
  return { periods, values };
}

/** A value with a gap on both sides: no line reaches it, so it needs a mark. */
const isIsolated = (values: (number | null)[], index: number): boolean =>
  values[index] != null &&
  values[index - 1] == null &&
  values[index + 1] == null;

export default function TimeseriesChart({
  unit,
  granularity,
  data,
  locale,
  today,
  title,
  from,
  to,
  height = CHART_HEIGHT,
}: Props) {
  const t = useTranslations();
  const label = useAnalyticsLabel();
  const { periods, values } = alignSeries(data, unit);
  if (values.every((series) => series.every((value) => value == null)))
    return <WidgetMessage kind="empty" />;

  const isTime = unit === 'ms';
  const format = (value: number | null) =>
    value == null ? null : formatValue(value, unit, locale);
  const lastValue = (index: number) => format(values[index].at(-1) ?? null);
  // The SVG means nothing to a screen reader: say what it shows instead.
  const summary = t('analyticsChartSummary', {
    title,
    from: formatDay(from),
    to: formatDay(to),
    period: formatDay(periods[periods.length - 1]),
    values: data.series
      .map(
        (s, index) =>
          `${label(s.labelKey, s.key)} ${
            lastValue(index) ?? t('analyticsNoValue')
          }`,
      )
      .join(', '),
  });
  // A week or month the range cuts short: drawn faded, and its tooltip says
  // how many of its days it covers.
  const partialByPeriod = new Map(
    data.series.flatMap((s) =>
      s.points.flatMap((p) => (p.partial ? [[p.period, p.partial]] : [])),
    ) as [string, { days: number; of: number }][],
  );
  const partialIndexes = periods.flatMap((period, index) =>
    partialByPeriod.has(period) ? [index] : [],
  );
  const showMarks = periods.length <= 31;
  // The last point covers today, so it can still change. When it is already
  // marked partial, the partial note says enough; when it is a gap, there is
  // no point to explain.
  const lastIsToday =
    today != null &&
    periods.at(-1) === periodContaining(today, granularity) &&
    !partialByPeriod.has(periods.at(-1) ?? '') &&
    values.some((series) => series.at(-1) != null);
  const tooltipTitle = (period: string) => {
    if (granularity === 'day') return formatDay(period);
    const span = periodSpan(period, granularity, from, to);
    const dates =
      span.from === span.to
        ? formatDay(span.from)
        : `${formatDay(span.from)} – ${formatDay(span.to)}`;
    const partial = partialByPeriod.get(period);
    return partial
      ? `${dates} (${t('analyticsPartialPointDays', partial)})`
      : dates;
  };

  return (
    <Box>
      <Box
        component="ul"
        className="flex flex-row flex-wrap gap-x-4 gap-y-1"
        sx={{ m: 0, p: 0, listStyle: 'none' }}
      >
        {data.series.map((s, index) => (
          <Box
            component="li"
            key={s.key}
            className="flex flex-row items-center gap-1.5"
            data-testid="series-legend"
          >
            <Box
              aria-hidden
              sx={{
                width: 10,
                height: 10,
                borderRadius: '3px',
                backgroundColor: SERIES_COLORS[index % SERIES_COLORS.length],
              }}
            />
            <Typography
              fontSize={12}
              color={muted}
              className={fontClassName.className}
            >
              {label(s.labelKey, s.key)}
            </Typography>
          </Box>
        ))}
      </Box>
      <Box
        role="img"
        aria-label={summary}
        data-testid="chart-summary"
        sx={{ height, mx: -1 }}
      >
        <LineChart
          partialIndexes={partialIndexes}
          height={height}
          // The right margin leaves room for half of the last tick label
          // ("11.2026"), which is centred on the last point.
          margin={{ top: 16, right: 36, bottom: 28, left: 56 }}
          grid={{ horizontal: true }}
          slotProps={{ legend: { hidden: true } }}
          xAxis={[
            {
              tickLabelStyle: TICK_LABEL_STYLE,
              scaleType: 'point',
              data: periods,
              valueFormatter: (period: string, context) =>
                context.location === 'tooltip'
                  ? tooltipTitle(period)
                  : // A week the range starts mid-way is labelled by its
                    // first day in range, not a Monday before the range.
                    formatPeriod(
                      granularity === 'week'
                        ? periodSpan(period, granularity, from, to).from
                        : period,
                      granularity,
                    ),
            },
          ]}
          yAxis={[
            {
              tickLabelStyle: TICK_LABEL_STYLE,
              // Times start at 0, or a small change would look dramatic.
              min: isTime ? 0 : undefined,
              valueFormatter: (value: number) =>
                formatTick(value, unit, locale),
            },
          ]}
          series={data.series.map((s, index) => ({
            id: s.key,
            data: values[index],
            label: label(s.labelKey, s.key),
            color: SERIES_COLORS[index % SERIES_COLORS.length],
            showMark: ({ index: point }: { index: number }) =>
              showMarks ||
              partialIndexes.includes(point) ||
              isIsolated(values[index], point),
            curve: 'linear' as const,
            valueFormatter: (value: number | null) => format(value) ?? '—',
          }))}
        />
      </Box>
      {partialIndexes.length > 0 && (
        <Typography
          fontSize={12}
          color={muted}
          className={fontClassName.className}
          data-testid="partial-points-note"
          sx={{ mt: 0.5 }}
        >
          {/* Counts read lower over fewer days; times don't. */}
          {t(
            isTime
              ? 'analyticsPartialPointsTimeNote'
              : 'analyticsPartialPointsNote',
          )}
        </Typography>
      )}
      {lastIsToday && (
        <Typography
          fontSize={12}
          color={muted}
          className={fontClassName.className}
          data-testid="partial-period-note"
          sx={{ mt: 0.5 }}
        >
          {label('analyticsPartialPeriodNote', '')}
        </Typography>
      )}
    </Box>
  );
}
