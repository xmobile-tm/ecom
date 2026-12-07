import type {
  BreakdownData,
  BreakdownRow,
} from '@/lib/analytics/metrics/types';
import { fill, fontClassName, muted, navy } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';

import { useAnalyticsLabel, WidgetMessage } from './WidgetCard';
import { BREAKDOWN_LABEL_KEYS, formatNumber } from './format';

type Props = {
  widgetId: string;
  data: BreakdownData;
  locale: string | undefined;
};

/**
 * A platform/locale/device breakdown, one row per value: its visitors (the
 * ranking, with a bar against the largest), then its visits and page views
 * on a line below. Stacked rather than in columns, so the card stays
 * readable at its narrowest (320px) however large the numbers get; the
 * labels are sentences ("1 789 визитов"), so no column header is needed.
 * The counts pick the plural form; the figures shown are formatted like the
 * rest of the dashboard (formatNumber), not by the message's own `#`.
 */
export default function BreakdownTable({ widgetId, data, locale }: Props) {
  const t = useTranslations();
  const label = useAnalyticsLabel();
  const { rows } = data;
  if (rows.length === 0) return <WidgetMessage kind="empty" />;

  const maxVisitors = Math.max(...rows.map((row) => row.visitors), 0);
  const rowLabel = (row: BreakdownRow): string => {
    const key = BREAKDOWN_LABEL_KEYS[widgetId]?.[row.key];
    if (key) return label(key, row.key);
    return row.key || label('analyticsUnknown');
  };

  return (
    <Box component="ol" sx={{ m: 0, p: 0, listStyle: 'none' }}>
      {rows.map((row) => {
        const share = maxVisitors > 0 ? row.visitors / maxVisitors : 0;
        return (
          <Box
            component="li"
            key={row.key || 'unknown'}
            data-testid="breakdown-row"
            className={fontClassName.className}
            sx={{ py: 0.75 }}
          >
            <Box className="flex flex-row items-baseline justify-between gap-3">
              {/* Wraps rather than truncates: a phone can't hover to read a
                  cut-off "Çärjow Türkmençesi". */}
              <Typography
                fontSize={14}
                className={fontClassName.className}
                sx={{ minWidth: 0, overflowWrap: 'anywhere' }}
              >
                {rowLabel(row)}
              </Typography>
              <Typography
                fontSize={12}
                color={muted}
                data-testid="breakdown-visitors"
                className={fontClassName.className}
                sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}
              >
                {t.rich('analyticsBreakdownVisitors', {
                  count: row.visitors,
                  shown: formatNumber(row.visitors, locale),
                  b: (chunks) => (
                    <Box
                      component="strong"
                      sx={{ fontSize: 14, fontWeight: 600, color: navy }}
                    >
                      {chunks}
                    </Box>
                  ),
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
                sx={{
                  width: `${share * 100}%`,
                  height: '100%',
                  backgroundColor: navy,
                  opacity: 0.7,
                }}
              />
            </Box>
            <Typography
              fontSize={12}
              color={muted}
              data-testid="breakdown-detail"
              className={fontClassName.className}
              sx={{ mt: 0.5 }}
            >
              {t('analyticsBreakdownDetail', {
                sessions: row.sessions,
                sessionsShown: formatNumber(row.sessions, locale),
                pageviews: row.pageviews,
                pageviewsShown: formatNumber(row.pageviews, locale),
              })}
            </Typography>
          </Box>
        );
      })}
    </Box>
  );
}
