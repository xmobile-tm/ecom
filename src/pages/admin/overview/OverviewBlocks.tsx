import type {
  ActionableOrderStatus,
  AdminOverview,
  HiddenReason,
  OverviewHiddenGroup,
  OverviewHiddenProduct,
} from '@/lib/adminOverviewTypes';
import { formatActivityTime } from '@/pages/lib/adminActivity';
import { parseName } from '@/pages/lib/utils';
import { fontClassName, hairline, muted, navy, red } from '@/styles/theme';
import ImageNotSupportedOutlinedIcon from '@mui/icons-material/ImageNotSupportedOutlined';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import { Box, Button, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import type { ReactNode } from 'react';
import OverviewStats from './OverviewStats';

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
  area,
  column = false,
}: {
  title: string;
  /** Shown before the title, e.g. a warning sign. */
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  testId: string;
  /** Tints the border red: something here needs staff. */
  attention?: boolean;
  /** Name of the grid area this card sits in. */
  area?: string;
  /** Stacks the content, so a child can take up the card's leftover height. */
  column?: boolean;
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
        gridArea: area,
        ...(column && { display: 'flex', flexDirection: 'column' }),
      }}
    >
      <Box
        className="flex items-center justify-between gap-2"
        sx={{ mb: 1.5, minHeight: 40 }}
      >
        <Box className="flex items-center gap-1" sx={{ minWidth: 0 }}>
          {icon}
          <Typography
            className={fontClassName.className}
            fontWeight={600}
            fontSize={16}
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
    // The last column has a fixed width so every row, header included, lines
    // up: an `auto` column sizes itself per row and made the others drift.
    sm: 'minmax(0, 1.6fr) minmax(0, 1fr) minmax(0, 1.2fr) 116px',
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

/** Least free height, in px, that fits the cheer's icon and text. */
const CHEER_MIN_HEIGHT = 120;

/**
 * Encouragement in the room a partly filled card has left. Size containment
 * gives it no height of its own, so it never makes the card grow, and it stays
 * hidden unless the leftover room is big enough.
 */
function PricesCheer() {
  const t = useTranslations();
  return (
    <Box sx={{ flex: '1 1 0', minHeight: 0, containerType: 'size' }}>
      <Box
        data-testid="overview-stale-cheer"
        sx={{
          display: 'none',
          height: '100%',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 1,
          textAlign: 'center',
          [`@container (min-height: ${CHEER_MIN_HEIGHT}px)`]: {
            display: 'flex',
          },
        }}
      >
        <Box
          sx={{
            width: 56,
            height: 56,
            borderRadius: '50%',
            display: 'grid',
            placeItems: 'center',
            color: '#fff',
            background: `linear-gradient(135deg, ${navy}, #7b6fe0)`,
            boxShadow: '0 6px 18px rgba(32,22,110,.25)',
          }}
        >
          <AutoAwesomeRoundedIcon sx={{ fontSize: 30 }} />
        </Box>
        <Typography
          className={fontClassName.className}
          sx={{ fontSize: 14, fontWeight: 600, color: navy, maxWidth: 240 }}
        >
          {t('adminOverviewStaleCheer')}
        </Typography>
      </Box>
    </Box>
  );
}

/** A mini product card; an icon stands in when there is no photo. */
function MiniProductCard({
  item,
  locale,
  onEdit,
}: {
  item: OverviewHiddenProduct;
  locale: string;
  onEdit: (productId: string) => void;
}) {
  return (
    <Box
      component="button"
      type="button"
      onClick={() => onEdit(item.id)}
      data-testid="overview-mini-card"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 0.75,
        p: 1,
        minWidth: 0,
        width: '100%',
        font: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
        borderRadius: 2.5,
        border: `1px solid ${hairline}`,
        color: 'inherit',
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
  onEditProduct,
}: {
  data: AdminOverview;
  now: number;
  locale?: string;
  onEditProduct: (productId: string) => void;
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
      {/* One row per group on wide screens (8 cards), two rows of three on a
          phone (6 cards); the rest is behind "View all". */}
      <Box
        sx={{
          display: 'grid',
          gap: 1,
          gridTemplateColumns: {
            xs: 'repeat(3, minmax(0, 1fr))',
            sm: 'repeat(6, minmax(0, 1fr))',
            md: 'repeat(8, minmax(0, 1fr))',
          },
        }}
      >
        {group.items.slice(0, 8).map((item, index) => (
          <Box
            key={item.id}
            sx={{
              display: index < 6 ? 'block' : { xs: 'none', md: 'block' },
              minWidth: 0,
            }}
          >
            <MiniProductCard
              item={item}
              locale={locale}
              onEdit={onEditProduct}
            />
          </Box>
        ))}
      </Box>
    </Box>
  );

  return (
    <Box className="flex flex-col gap-3">
      <Box
        sx={{
          display: 'grid',
          gap: 1.5,
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: '2fr 1fr' },
          gridTemplateAreas: {
            xs: '"orders" "chats" "prices" "stats"',
            md: '"orders prices" "chats stats"',
          },
          alignItems: 'stretch',
        }}
      >
        <Card
          area="orders"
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
                <span>{t('adminOverviewColCustomer')}</span>
                <span>{t('adminOverviewColAmount')}</span>
                <span>{t('createdAt')}</span>
                <span style={{ justifySelf: 'end' }}>
                  {t('adminOverviewColStatus')}
                </span>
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
                  <Box
                    component="span"
                    sx={{
                      gridRow: 1,
                      gridColumn: 1,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      fontWeight: { xs: 600, sm: 400 },
                    }}
                  >
                    {order.customerName ?? '—'}
                  </Box>
                  <Box
                    component="span"
                    sx={{
                      gridRow: { xs: 2, sm: 1 },
                      gridColumn: { xs: 2, sm: 2 },
                      textAlign: { xs: 'right', sm: 'left' },
                      whiteSpace: 'nowrap',
                      fontWeight: 600,
                    }}
                  >
                    {order.totalPrice} TMT
                  </Box>
                  <Box
                    component="span"
                    data-testid="overview-order-created"
                    sx={{
                      gridRow: { xs: 2, sm: 1 },
                      gridColumn: { xs: 1, sm: 3 },
                      color: muted,
                      whiteSpace: 'nowrap',
                      fontSize: 13,
                    }}
                  >
                    {formatActivityTime(order.createdAt)}
                  </Box>
                  <Box
                    sx={{
                      gridRow: 1,
                      gridColumn: { xs: 2, sm: 4 },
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

        <Card
          area="chats"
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
          area="prices"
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
          column
          action={viewAll('/admin/prices/update')}
        >
          <Box
            component={Link}
            href="/admin/prices/update"
            data-testid="overview-stale"
            sx={
              prices.staleCount > 0
                ? {
                    display: 'block',
                    textDecoration: 'none',
                    color: '#c62828',
                    fontWeight: 700,
                  }
                : {
                    flex: 1,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 1,
                    textAlign: 'center',
                    textDecoration: 'none',
                    color: '#2e7d32',
                    fontWeight: 600,
                  }
            }
          >
            {prices.staleCount === 0 && (
              <CheckCircleRoundedIcon
                data-testid="overview-stale-done"
                sx={{ fontSize: 112 }}
              />
            )}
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
              {prices.staleBySubcategory.slice(0, 6).map((row) => (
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
          {prices.staleCount > 0 && <PricesCheer />}
        </Card>

        <Box sx={{ gridArea: 'stats', minWidth: 0 }}>
          <OverviewStats />
        </Box>
      </Box>

      {hidden.length > 0 && (
        <Card testId="overview-hidden" title={t('adminOverviewHidden')}>
          {hidden.map(renderHidden)}
          <Box sx={{ mt: 2, display: 'flex', justifyContent: 'flex-end' }}>
            <Button
              component={Link}
              href="/admin/products/hidden"
              variant="outlined"
              data-testid="overview-hidden-view-all"
              className={fontClassName.className}
              sx={{ textTransform: 'none', fontWeight: 600 }}
            >
              {t('viewAll')} →
            </Button>
          </Box>
        </Card>
      )}
    </Box>
  );
}
