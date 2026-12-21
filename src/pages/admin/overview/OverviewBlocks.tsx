import type {
  AdminOverview,
  HiddenReason,
  OverviewHiddenGroup,
} from '@/lib/adminOverviewTypes';
import { fontClassName, hairline, muted } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';

const HIDDEN_LABEL_KEYS: Record<HiddenReason, string> = {
  noImage: 'adminOverviewHiddenNoImage',
  noPrice: 'adminOverviewHiddenNoPrice',
};

/** Minutes, hours or days since `iso`, as an i18n key and a number. */
export function waitingParts(
  iso: string,
  now: number,
): { key: string; count: number } {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 60) return { key: 'adminOverviewWaitMin', count: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return { key: 'adminOverviewWaitHour', count: hours };
  return { key: 'adminOverviewWaitDay', count: Math.floor(hours / 24) };
}

function Card({
  title,
  action,
  children,
  testId,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  testId: string;
}) {
  return (
    <Box
      data-testid={testId}
      sx={{
        backgroundColor: '#fff',
        border: `1px solid ${hairline}`,
        borderRadius: 3,
        p: 2,
        minWidth: 0,
      }}
    >
      <Box className="flex items-center justify-between gap-2 mb-2">
        <Typography className={fontClassName.className} fontWeight={600}>
          {title}
        </Typography>
        {action}
      </Box>
      {children}
    </Box>
  );
}

const rowSx = {
  display: 'flex',
  justifyContent: 'space-between',
  gap: 1,
  py: 1,
  borderTop: `1px solid ${hairline}`,
  color: 'inherit',
  textDecoration: 'none',
  minWidth: 0,
} as const;

function Muted({ children }: { children: ReactNode }) {
  return (
    <Typography
      className={fontClassName.className}
      sx={{ color: muted, fontSize: 14 }}
    >
      {children}
    </Typography>
  );
}

function ellipsis(text: string) {
  return (
    <Typography
      className={fontClassName.className}
      noWrap
      sx={{ minWidth: 0, fontSize: 14 }}
    >
      {text}
    </Typography>
  );
}

export default function OverviewBlocks({
  data,
  now,
  locale,
}: {
  data: AdminOverview;
  now: number;
  locale?: string;
}) {
  const t = useTranslations();
  const { chats, orders, prices } = data;
  const hidden = data.hiddenProducts.filter((group) => group.count > 0);
  const orderTotal =
    orders.countsByStatus.PENDING +
    orders.countsByStatus.IN_PROGRESS +
    orders.countsByStatus.ON_THE_WAY;

  const viewAll = (href: string) => (
    <Link href={href} className={fontClassName.className}>
      {t('viewAll')}
    </Link>
  );

  const renderHidden = (group: OverviewHiddenGroup) => (
    <Box key={group.reason} data-testid={`overview-hidden-${group.reason}`}>
      <Typography
        className={fontClassName.className}
        sx={{ fontSize: 14, fontWeight: 600, mt: 1 }}
      >
        {t(HIDDEN_LABEL_KEYS[group.reason])}: {group.count}
      </Typography>
      {group.items.map((item) => (
        <Box
          key={item.id}
          component={Link}
          href={`/product/${item.slug}`}
          sx={rowSx}
        >
          {ellipsis(item.name)}
        </Box>
      ))}
      {group.count > group.items.length && (
        <Muted>
          {t('adminOverviewMore', { count: group.count - group.items.length })}
        </Muted>
      )}
    </Box>
  );

  return (
    <Box
      sx={{
        display: 'grid',
        gap: 1.5,
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))',
      }}
    >
      <Card
        testId="overview-chats"
        title={`${t('adminOverviewChats')}${chats.total > 0 ? ` (${chats.total})` : ''}`}
        action={chats.total > 0 ? viewAll('/admin/chat') : undefined}
      >
        {chats.items.length === 0 ? (
          <Muted>{t('adminOverviewChatsEmpty')}</Muted>
        ) : (
          chats.items.map((chat) => {
            const wait = waitingParts(chat.waitingSince, now);
            return (
              <Box
                key={chat.sessionId}
                component={Link}
                href={`/admin/chat?session=${chat.sessionId}`}
                sx={rowSx}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Typography
                    className={fontClassName.className}
                    noWrap
                    sx={{ fontSize: 14, fontWeight: 600 }}
                  >
                    {chat.customerName}
                  </Typography>
                  {ellipsis(chat.preview)}
                </Box>
                <Muted>{t(wait.key, { count: wait.count })}</Muted>
              </Box>
            );
          })
        )}
      </Card>

      <Card
        testId="overview-orders"
        title={t('adminOverviewOrders')}
        action={viewAll('/admin/orders')}
      >
        <Box className="flex flex-wrap gap-x-4 gap-y-1 mb-1">
          <Typography className={fontClassName.className} fontSize={14}>
            {t('pending')}: {orders.countsByStatus.PENDING}
          </Typography>
          <Typography className={fontClassName.className} fontSize={14}>
            {t('inProgress')}: {orders.countsByStatus.IN_PROGRESS}
          </Typography>
          <Typography className={fontClassName.className} fontSize={14}>
            {t('onTheWay')}: {orders.countsByStatus.ON_THE_WAY}
          </Typography>
        </Box>
        <Muted>{t('adminOverviewOrdersToday', { count: orders.today })}</Muted>
        {orderTotal === 0 && orders.latest.length === 0 ? (
          <Box sx={{ mt: 1 }}>
            <Muted>{t('adminOverviewOrdersEmpty')}</Muted>
          </Box>
        ) : (
          orders.latest.map((order) => (
            <Box
              key={order.id}
              component={Link}
              href={`/admin/orders/${order.id}`}
              sx={rowSx}
            >
              {ellipsis(
                `#${order.orderNumber} ${order.customerName ?? ''}`.trim(),
              )}
              <Muted>{order.totalPrice}</Muted>
            </Box>
          ))
        )}
      </Card>

      <Card
        testId="overview-prices"
        title={t('prices')}
        action={viewAll('/admin/prices')}
      >
        <Box
          component={Link}
          href="/admin/prices"
          data-testid="overview-stale"
          sx={{
            display: 'block',
            textDecoration: 'none',
            color: prices.staleCount > 0 ? '#c62828' : 'inherit',
            fontWeight: prices.staleCount > 0 ? 700 : 400,
          }}
        >
          <Typography className={fontClassName.className} fontWeight="inherit">
            {prices.staleCount > 0
              ? t('adminOverviewStale', { count: prices.staleCount })
              : t('adminOverviewStaleNone')}
          </Typography>
        </Box>
        {prices.dollarRate && (
          <Box sx={{ mt: 1 }} data-testid="overview-rate">
            <Typography className={fontClassName.className} fontSize={14}>
              {t('adminOverviewDollarRate')}: {prices.dollarRate.rate}
            </Typography>
            <Muted>
              {t('adminOverviewUpdatedAt', {
                date: new Date(prices.dollarRate.updatedAt).toLocaleString(
                  locale,
                  { timeZone: 'Asia/Ashgabat' },
                ),
              })}
            </Muted>
          </Box>
        )}
      </Card>

      {hidden.length > 0 && (
        <Card testId="overview-hidden" title={t('adminOverviewHidden')}>
          {hidden.map(renderHidden)}
        </Card>
      )}
    </Box>
  );
}
