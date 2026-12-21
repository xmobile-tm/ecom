import type {
  ActionableOrderStatus,
  AdminOverview,
  HiddenReason,
  OverviewHiddenGroup,
  OverviewHiddenProduct,
} from '@/lib/adminOverviewTypes';
import { parseName } from '@/pages/lib/utils';
import { fontClassName, hairline, muted, navy, red } from '@/styles/theme';
import ImageNotSupportedOutlinedIcon from '@mui/icons-material/ImageNotSupportedOutlined';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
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
  icon,
  action,
  children,
  testId,
  attention = false,
}: {
  title: string;
  /** Shown before the title, e.g. a warning sign. */
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  testId: string;
  /** Tints the border red: something here needs staff. */
  attention?: boolean;
}) {
  return (
    <Box
      data-testid={testId}
      sx={{
        backgroundColor: '#fff',
        border: `1px solid ${attention ? '#f3b6bb' : hairline}`,
        borderRadius: 3,
        p: 2,
        minWidth: 0,
      }}
    >
      <Box className="flex items-center justify-between gap-2 mb-2">
        <Box className="flex items-center gap-1" sx={{ minWidth: 0 }}>
          {icon}
          <Typography
            className={fontClassName.className}
            fontWeight={600}
            sx={{ minWidth: 0 }}
          >
            {title}
          </Typography>
        </Box>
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

const STATUS_PILLS: Record<
  ActionableOrderStatus,
  { labelKey: string; bg: string; color: string }
> = {
  PENDING: { labelKey: 'pending', bg: '#FDECEE', color: '#b91423' },
  IN_PROGRESS: { labelKey: 'inProgress', bg: '#eeedf8', color: navy },
  ON_THE_WAY: { labelKey: 'onTheWay', bg: '#fff3e0', color: '#d97706' },
};

const ordersGridSx = {
  display: 'grid',
  gridTemplateColumns: {
    xs: 'minmax(0, 1fr) auto',
    sm: 'minmax(0, 1fr) minmax(0, 1.4fr) minmax(0, 1fr) auto',
  },
  columnGap: 1.5,
  rowGap: 0.25,
  alignItems: 'center',
} as const;

function StatusPill({ status }: { status: ActionableOrderStatus }) {
  const t = useTranslations();
  const pill = STATUS_PILLS[status];
  return (
    <Box
      component="span"
      className={fontClassName.className}
      sx={{
        fontSize: 12,
        fontWeight: 600,
        px: 1.25,
        py: 0.25,
        borderRadius: 99,
        whiteSpace: 'nowrap',
        backgroundColor: pill.bg,
        color: pill.color,
      }}
    >
      {t(pill.labelKey)}
    </Box>
  );
}

/** A mini product card; an icon stands in when there is no photo. */
function MiniProductCard({
  item,
  locale,
}: {
  item: OverviewHiddenProduct;
  locale: string;
}) {
  return (
    <Box
      component={Link}
      href={`/product/${item.slug}`}
      data-testid="overview-mini-card"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 0.75,
        p: 1,
        minWidth: 0,
        borderRadius: 2.5,
        border: `1px solid ${hairline}`,
        color: 'inherit',
        textDecoration: 'none',
        backgroundColor: '#fff',
        transition: 'box-shadow .15s, transform .15s',
        '&:hover': {
          boxShadow: '0 4px 14px rgba(32,22,110,.12)',
          transform: 'translateY(-1px)',
        },
      }}
    >
      <Box
        sx={{
          aspectRatio: '1 / 1',
          borderRadius: 2,
          overflow: 'hidden',
          backgroundColor: '#F5F5F8',
          display: 'grid',
          placeItems: 'center',
        }}
      >
        {item.imageUrl ? (
          <Box
            component="img"
            src={item.imageUrl}
            alt=""
            loading="lazy"
            sx={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <ImageNotSupportedOutlinedIcon
            data-testid="overview-mini-card-noimage"
            sx={{ fontSize: 34, color: '#b9b8c6' }}
          />
        )}
      </Box>
      <Typography
        className={fontClassName.className}
        sx={{
          fontSize: 12.5,
          lineHeight: 1.25,
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
          minHeight: '2.5em',
        }}
      >
        {parseName(item.name, locale) || item.name}
      </Typography>
      {item.price != null && (
        <Typography
          className={fontClassName.className}
          sx={{ fontSize: 12, fontWeight: 700, color: navy }}
        >
          {item.price} TMT
        </Typography>
      )}
    </Box>
  );
}

export default function OverviewBlocks({
  data,
  now,
  locale = 'ru',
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
    <Link
      href={href}
      className={fontClassName.className}
      style={{ color: navy, fontWeight: 600, whiteSpace: 'nowrap' }}
    >
      {t('viewAll')} →
    </Link>
  );

  const renderHidden = (group: OverviewHiddenGroup) => (
    <Box key={group.reason} data-testid={`overview-hidden-${group.reason}`}>
      <Typography
        className={fontClassName.className}
        sx={{ fontSize: 14, fontWeight: 600, mt: 1, mb: 1 }}
      >
        {t(HIDDEN_LABEL_KEYS[group.reason])}: {group.count}
      </Typography>
      <Box
        sx={{
          display: 'grid',
          gap: 1,
          gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))',
        }}
      >
        {group.items.map((item) => (
          <MiniProductCard key={item.id} item={item} locale={locale} />
        ))}
      </Box>
      {group.count > group.items.length && (
        <Box sx={{ mt: 1 }}>
          <Muted>
            {t('adminOverviewMore', {
              count: group.count - group.items.length,
            })}
          </Muted>
        </Box>
      )}
    </Box>
  );

  return (
    <Box className="flex flex-col gap-3">
      <Box
        sx={{
          display: 'grid',
          gap: 1.5,
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: '2fr 1fr' },
          alignItems: 'start',
        }}
      >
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
          <Muted>
            {t('adminOverviewOrdersToday', { count: orders.today })}
          </Muted>
          {orderTotal === 0 && orders.latest.length === 0 ? (
            <Box sx={{ mt: 1 }}>
              <Muted>{t('adminOverviewOrdersEmpty')}</Muted>
            </Box>
          ) : (
            <Box sx={{ mt: 1 }}>
              <Box
                sx={{
                  ...ordersGridSx,
                  display: { xs: 'none', sm: 'grid' },
                  py: 0.75,
                  borderBottom: `1px solid ${hairline}`,
                  color: muted,
                  fontSize: 12,
                  fontWeight: 600,
                }}
                className={fontClassName.className}
              >
                <span>{t('order')}</span>
                <span>{t('adminOverviewColCustomer')}</span>
                <span>{t('adminOverviewColAmount')}</span>
                <span>{t('adminOverviewColStatus')}</span>
              </Box>
              {orders.latest.map((order) => (
                <Box
                  key={order.id}
                  component={Link}
                  href={`/admin/orders/${order.id}`}
                  className={fontClassName.className}
                  data-testid="overview-order-row"
                  sx={{
                    ...ordersGridSx,
                    py: 1.25,
                    borderBottom: `1px solid ${hairline}`,
                    color: 'inherit',
                    textDecoration: 'none',
                    fontSize: 14,
                    '&:last-child': { borderBottom: 0 },
                    '&:hover': { backgroundColor: '#fafbfc' },
                  }}
                >
                  <b>#{order.orderNumber}</b>
                  <Box
                    component="span"
                    sx={{
                      color: { xs: muted, sm: 'inherit' },
                      gridRow: { xs: 2, sm: 'auto' },
                      gridColumn: { xs: 1, sm: 'auto' },
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      fontSize: { xs: 13, sm: 14 },
                    }}
                  >
                    {order.customerName ?? '—'}
                  </Box>
                  <Box
                    component="span"
                    sx={{
                      gridRow: { xs: 2, sm: 'auto' },
                      gridColumn: { xs: 2, sm: 'auto' },
                      textAlign: { xs: 'right', sm: 'left' },
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {order.totalPrice} TMT
                  </Box>
                  <Box
                    sx={{
                      gridRow: { xs: 1, sm: 'auto' },
                      gridColumn: { xs: 2, sm: 'auto' },
                      justifySelf: 'end',
                    }}
                  >
                    <StatusPill status={order.status} />
                  </Box>
                </Box>
              ))}
            </Box>
          )}
        </Card>

        <Box className="flex flex-col gap-3" sx={{ minWidth: 0 }}>
          <Card
            testId="overview-chats"
            attention={chats.total > 0}
            icon={
              chats.total > 0 ? (
                <ChatBubbleOutlineIcon
                  data-testid="overview-chats-alert"
                  aria-label={t('adminOverviewChatsAttention')}
                  sx={{ fontSize: 20, color: red }}
                />
              ) : undefined
            }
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
                    <Typography
                      className={fontClassName.className}
                      sx={{ color: red, fontSize: 13, whiteSpace: 'nowrap' }}
                    >
                      {t(wait.key, { count: wait.count })}
                    </Typography>
                  </Box>
                );
              })
            )}
          </Card>

          <Card
            testId="overview-prices"
            attention={prices.staleCount > 0}
            icon={
              prices.staleCount > 0 ? (
                <WarningAmberRoundedIcon
                  data-testid="overview-stale-warning"
                  sx={{ fontSize: 22, color: '#d97706' }}
                />
              ) : undefined
            }
            title={t('prices')}
            action={viewAll('/admin/prices/update')}
          >
            <Box
              component={Link}
              href="/admin/prices/update"
              data-testid="overview-stale"
              sx={{
                display: 'block',
                textDecoration: 'none',
                color: prices.staleCount > 0 ? '#c62828' : 'inherit',
                fontWeight: prices.staleCount > 0 ? 700 : 400,
              }}
            >
              <Typography
                className={fontClassName.className}
                fontWeight="inherit"
              >
                {prices.staleCount > 0
                  ? t('adminOverviewStale', { count: prices.staleCount })
                  : t('adminOverviewStaleNone')}
              </Typography>
            </Box>
            {prices.staleBySubcategory.length > 0 && (
              <Box data-testid="overview-stale-list" sx={{ mt: 1 }}>
                <Muted>{t('adminOverviewStaleBySubcategory')}</Muted>
                {prices.staleBySubcategory.map((row) => (
                  <Box
                    key={row.id}
                    component={Link}
                    href="/admin/prices/update"
                    sx={rowSx}
                  >
                    {ellipsis(parseName(row.name, locale) || row.name)}
                    <Typography
                      className={fontClassName.className}
                      sx={{ fontSize: 14, fontWeight: 700, color: '#c62828' }}
                    >
                      {row.count}
                    </Typography>
                  </Box>
                ))}
              </Box>
            )}
          </Card>
        </Box>
      </Box>

      {hidden.length > 0 && (
        <Card testId="overview-hidden" title={t('adminOverviewHidden')}>
          {hidden.map(renderHidden)}
        </Card>
      )}
    </Box>
  );
}
