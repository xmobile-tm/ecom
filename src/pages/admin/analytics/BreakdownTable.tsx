import type {
  BreakdownData,
  BreakdownRow,
} from '@/lib/analytics/metrics/types';
import { fill, fontClassName, muted, navy } from '@/styles/theme';
import { Box } from '@mui/material';

import { useAnalyticsLabel, WidgetMessage } from './WidgetCard';
import { BREAKDOWN_LABEL_KEYS, formatNumber } from './format';

type Props = {
  widgetId: string;
  data: BreakdownData;
  locale: string | undefined;
};

/** The columns, in order; the first one ranks the rows and sizes the bars. */
const COLUMNS = [
  { field: 'visitors', labelKey: 'analyticsVisitors' },
  { field: 'sessions', labelKey: 'analyticsSessions' },
  { field: 'pageviews', labelKey: 'analyticsColumnPageviews' },
] as const satisfies readonly {
  field: keyof BreakdownRow;
  labelKey: string;
}[];

const cell = {
  py: 0.75,
  fontSize: 14,
  fontVariantNumeric: 'tabular-nums',
  textAlign: 'right',
  whiteSpace: 'nowrap',
  pl: 1,
} as const;

/**
 * A platform/locale/device breakdown: visitors, visits and page views per
 * value, with a bar of each row's share of the largest visitor count.
 */
export default function BreakdownTable({ widgetId, data, locale }: Props) {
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
    <Box
      component="table"
      className={fontClassName.className}
      sx={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'auto' }}
    >
      <Box component="thead">
        <Box component="tr">
          <Box component="td" sx={{ p: 0 }} />
          {COLUMNS.map((column) => (
            <Box
              component="th"
              scope="col"
              key={column.field}
              sx={{
                ...cell,
                pt: 0,
                fontSize: 11,
                fontWeight: 500,
                color: muted,
              }}
            >
              {label(column.labelKey)}
            </Box>
          ))}
        </Box>
      </Box>
      <Box component="tbody">
        {rows.map((row) => {
          const text = rowLabel(row);
          const share = maxVisitors > 0 ? row.visitors / maxVisitors : 0;
          return (
            <Box
              component="tr"
              key={row.key || 'unknown'}
              data-testid="breakdown-row"
              sx={{ verticalAlign: 'top' }}
            >
              <Box
                component="th"
                scope="row"
                sx={{
                  py: 0.75,
                  fontSize: 14,
                  fontWeight: 400,
                  textAlign: 'left',
                  width: '100%',
                  maxWidth: 0,
                }}
              >
                {/* Wraps rather than truncates: the values are short
                    ("Çärjow Türkmençesi" is the longest), and a phone
                    can't hover to read a cut-off one. */}
                <Box
                  component="span"
                  sx={{ display: 'block', overflowWrap: 'anywhere' }}
                >
                  {text}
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
              </Box>
              {COLUMNS.map((column, index) => (
                <Box
                  component="td"
                  key={column.field}
                  data-testid={`breakdown-${column.field}`}
                  sx={{
                    ...cell,
                    fontWeight: index === 0 ? 600 : 400,
                    color: index === 0 ? navy : 'inherit',
                  }}
                >
                  {formatNumber(row[column.field], locale)}
                </Box>
              ))}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}
