import {
  analyticsRequestPath,
  periodStartOf,
} from '@/lib/analytics/adminQuery';
import type {
  AnalyticsResponse,
  AnalyticsWidgetResult,
} from '@/lib/analytics/metrics/types';
import { isSuperuserGrade } from '@/lib/roles';
import { formatNumber, formatTmtExact } from '@/pages/admin/analytics/format';
import { useAshgabatToday } from '@/pages/admin/analytics/useAshgabatToday';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { fontClassName, hairline, muted, navy } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

type Loaded = {
  today: AnalyticsResponse | null;
  week: AnalyticsResponse | null;
};

const widgetOf = (
  response: AnalyticsResponse | null,
  id: string,
): AnalyticsWidgetResult['data'] =>
  response?.widgets.find((widget) => widget.id === id)?.data ?? null;

function Tile({
  title,
  testId,
  tall,
  children,
}: {
  tall?: boolean;
  title: string;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <Box
      component="section"
      aria-label={title}
      data-testid={testId}
      sx={{
        backgroundColor: '#fff',
        border: `1px solid ${hairline}`,
        borderRadius: 3,
        p: 1.75,
        minWidth: 0,
        gridRow: tall ? 'span 2' : undefined,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: 0.75,
      }}
    >
      <Typography
        className={fontClassName.className}
        sx={{ color: muted, fontSize: 13, lineHeight: 1.3 }}
      >
        {title}
      </Typography>
      {children}
    </Box>
  );
}

/** A KPI's number; null when it failed to load or nothing was measured. */
const kpiValue = (data: AnalyticsWidgetResult['data']): number | null =>
  data?.kind === 'kpi' ? data.value : null;

const valueSx = {
  fontWeight: 700,
  fontSize: 20,
  color: navy,
  lineHeight: 1.2,
  wordBreak: 'break-word',
} as const;

/**
 * Four small numbers for the Overview: Telekom balance, visitors today,
 * revenue this week and the product viewed most today. Revenue is
 * superuser-only, so an admin sees the total user count instead. All of it
 * comes from the analytics API, which already tracks it.
 */
export default function OverviewStats({
  today: todayProp,
}: {
  today?: string;
}) {
  const t = useTranslations();
  const { locale } = useRouter();
  const { user, accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const today = useAshgabatToday(todayProp);
  const superuser = isSuperuserGrade(user?.grade);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  const hasToken = Boolean(accessToken);

  useEffect(() => {
    if (!hasToken) return undefined;
    let cancelled = false;
    const get = (path: string) =>
      fetchWithCreds<AnalyticsResponse>({
        accessToken: tokenRef.current ?? '',
        path,
        method: 'GET',
      })
        .then((res) => (res.success && res.data ? res.data : null))
        .catch(() => null);
    Promise.all([
      get(
        analyticsRequestPath({
          from: today,
          to: today,
          granularity: 'day',
          locale,
          limit: 1,
          widgets: ['kpi_visitors', 'top_products'],
        }),
      ),
      superuser
        ? get(
            analyticsRequestPath({
              from: periodStartOf(today, 'week'),
              to: today,
              granularity: 'day',
              locale,
              widgets: ['kpi_revenue', 'kpi_orders_completed'],
            }),
          )
        : Promise.resolve(null),
    ]).then(([todayData, weekData]) => {
      if (!cancelled) setLoaded({ today: todayData, week: weekData });
    });
    return () => {
      cancelled = true;
    };
  }, [hasToken, fetchWithCreds, today, locale, superuser]);

  const dash = '—';
  const balance = loaded?.today?.telekomBalance ?? loaded?.week?.telekomBalance;
  const userCount = loaded?.today?.userCount ?? loaded?.week?.userCount;
  const visitors = kpiValue(widgetOf(loaded?.today ?? null, 'kpi_visitors'));
  const revenue = kpiValue(widgetOf(loaded?.week ?? null, 'kpi_revenue'));
  const completed = kpiValue(
    widgetOf(loaded?.week ?? null, 'kpi_orders_completed'),
  );
  const topData = widgetOf(loaded?.today ?? null, 'top_products');
  const top = topData?.kind === 'topN' ? topData.rows[0] : undefined;

  return (
    <Box
      data-testid="overview-stats"
      sx={{
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        gridAutoRows: '1fr',
        height: '100%',
        gap: 1.5,
      }}
    >
      <Tile title={t('telekomBalance')} testId="overview-stat-telekom">
        <Typography className={fontClassName.className} sx={valueSx}>
          {balance == null ? dash : formatTmtExact(balance, locale)}
        </Typography>
      </Tile>
      <Tile
        title={t('adminOverviewStatVisitors')}
        testId="overview-stat-visitors"
      >
        <Typography className={fontClassName.className} sx={valueSx}>
          {visitors == null ? dash : formatNumber(visitors, locale)}
        </Typography>
      </Tile>
      {superuser ? (
        <Tile
          title={t('adminOverviewStatRevenueWeek')}
          testId="overview-stat-revenue"
        >
          <Typography className={fontClassName.className} sx={valueSx}>
            {revenue == null ? dash : formatTmtExact(revenue, locale)}
          </Typography>
        </Tile>
      ) : (
        <Tile title={t('totalUserCount')} testId="overview-stat-users">
          <Typography className={fontClassName.className} sx={valueSx}>
            {userCount == null ? dash : formatNumber(userCount, locale)}
          </Typography>
        </Tile>
      )}
      <Tile
        tall={superuser}
        title={t('adminOverviewStatTopToday')}
        testId="overview-stat-top"
      >
        {top?.imageUrl && (
          <Box
            component="img"
            src={top.imageUrl}
            alt=""
            sx={{
              flex: 1,
              minHeight: 0,
              width: '100%',
              objectFit: 'contain',
            }}
          />
        )}
        {top ? (
          <Typography
            className={fontClassName.className}
            component={top.href ? Link : 'p'}
            {...(top.href ? { href: top.href } : {})}
            title={top.label || top.key}
            sx={{
              ...valueSx,
              fontSize: 15,
              color: navy,
              textDecoration: 'none',
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}
          >
            {top.label || top.key}
          </Typography>
        ) : (
          <Typography className={fontClassName.className} sx={valueSx}>
            {dash}
          </Typography>
        )}
      </Tile>
      {superuser && (
        <Tile
          title={t('adminOverviewStatOrdersCompletedWeek')}
          testId="overview-stat-completed"
        >
          <Typography className={fontClassName.className} sx={valueSx}>
            {completed == null ? dash : formatNumber(completed, locale)}
          </Typography>
        </Tile>
      )}
    </Box>
  );
}
