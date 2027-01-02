import type { TimingData, TimingRow } from '@/lib/analytics/metrics/types';
import { fill, fontClassName, muted, navy, red } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';

import { NoValue, useAnalyticsLabel, WidgetMessage } from './WidgetCard';
import { BREAKDOWN_LABEL_KEYS, formatNumber, formatValue } from './format';

type Props = {
  widgetId: string;
  data: TimingData;
  locale: string | undefined;
};

const TIMES = [
  { key: 'fcp', labelKey: 'analyticsLoadFcp' },
  { key: 'lcp', labelKey: 'analyticsLoadLcp' },
  { key: 'ttfb', labelKey: 'analyticsLoadTtfb' },
  { key: 'nav', labelKey: 'analyticsLoadNav' },
] as const satisfies readonly { key: keyof TimingRow; labelKey: string }[];

/**
 * Fewer loads than this are too few to call a value the slowest: one visitor
 * on a bad connection would outrank thousands of ordinary loads.
 */
const MIN_LOADS_TO_COMPARE = 20;

/**
 * Load times per page type, platform, device or site, one row per value: how
 * many loads were measured (few loads, shaky times), a bar for the first
 * content against the slowest one, and the four times. Stacked like
 * BreakdownTable, since four times with their names don't fit side by side
 * in a 320px card; a wide card puts them on one line.
 */
export default function TimingTable({ widgetId, data, locale }: Props) {
  const t = useTranslations();
  const label = useAnalyticsLabel();
  const { rows } = data;
  if (rows.length === 0) return <WidgetMessage kind="empty" />;

  const measured = rows.filter((row) => row.fcp != null);
  const reliable = measured.filter((row) => row.loads >= MIN_LOADS_TO_COMPARE);
  // With few loads everywhere the bars still compare; no row is singled out.
  const slowest = Math.max(
    ...(reliable.length > 0 ? reliable : measured).map((row) => row.fcp ?? 0),
    0,
  );
  const slowestKey =
    reliable.length > 1
      ? reliable.find((row) => row.fcp === slowest)?.key
      : null;
  const rowLabel = (row: TimingRow): string => {
    const key = BREAKDOWN_LABEL_KEYS[widgetId]?.[row.key];
    return key ? label(key, row.key) : row.key || label('analyticsUnknown');
  };

  return (
    <Box
      component="ol"
      sx={{ m: 0, p: 0, listStyle: 'none', containerType: 'inline-size' }}
    >
      {rows.map((row) => {
        const isSlowest = row.key === slowestKey;
        const share = slowest > 0 ? Math.min((row.fcp ?? 0) / slowest, 1) : 0;
        return (
          <Box
            component="li"
            key={row.key || 'unknown'}
            data-testid="timing-row"
            className={fontClassName.className}
            sx={{ py: 1 }}
          >
            <Box className="flex flex-row items-baseline justify-between gap-3">
              <Box
                className="flex flex-row flex-wrap items-baseline gap-x-2"
                sx={{ minWidth: 0 }}
              >
                <Typography
                  fontSize={14}
                  className={fontClassName.className}
                  sx={{ minWidth: 0, overflowWrap: 'anywhere' }}
                >
                  {rowLabel(row)}
                </Typography>
                {isSlowest && (
                  <Typography
                    component="span"
                    fontSize={12}
                    fontWeight={600}
                    color={red}
                    data-testid="timing-slowest"
                    className={fontClassName.className}
                  >
                    {t('analyticsTimingSlowest')}
                  </Typography>
                )}
              </Box>
              <Typography
                fontSize={12}
                color={muted}
                data-testid="timing-loads"
                className={fontClassName.className}
                sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}
              >
                {t('analyticsTimingLoads', {
                  count: row.loads,
                  shown: formatNumber(row.loads, locale),
                })}
              </Typography>
            </Box>
            <Box
              aria-hidden
              sx={{
                mt: 0.5,
                height: 4,
                borderRadius: '2px',
                backgroundColor: fill,
                overflow: 'hidden',
              }}
            >
              <Box
                data-testid="timing-bar"
                sx={{
                  height: '100%',
                  backgroundColor: isSlowest ? red : navy,
                  opacity: 0.7,
                }}
                style={{ width: `${share * 100}%` }}
              />
            </Box>
            <Box
              component="dl"
              sx={{
                m: 0,
                mt: 0.75,
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                columnGap: 1.5,
                rowGap: 0.75,
                '@container (min-width: 440px)': {
                  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                },
              }}
            >
              {TIMES.map(({ key, labelKey }) => {
                const value = row[key];
                return (
                  <Box
                    key={key}
                    className="flex flex-col justify-between"
                    data-testid={`timing-${key}`}
                  >
                    <Typography
                      component="dt"
                      fontSize={12}
                      color={muted}
                      className={fontClassName.className}
                      sx={{ lineHeight: 1.3 }}
                    >
                      {label(labelKey)}
                    </Typography>
                    <Typography
                      component="dd"
                      fontSize={14}
                      fontWeight={600}
                      color={value == null ? muted : navy}
                      className={fontClassName.className}
                      sx={{ m: 0 }}
                    >
                      {value == null ? (
                        <NoValue />
                      ) : (
                        formatValue(value, 'ms', locale)
                      )}
                    </Typography>
                  </Box>
                );
              })}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
