import type { ChatOrderRef } from '@/pages/lib/types';
import { parseName } from '@/pages/lib/utils';
import OrderStatusBadge from '@/pages/orders/components/OrderStatusBadge';
import { chatMeta, hairline, ink, navy } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';

export interface ChatOrderCardProps {
  order: ChatOrderRef | null;
  href?: string;
  showDate?: boolean;
}

function formatOrderDate(value: Date | string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const intlLocale = locale === 'tk' || locale === 'ch' ? 'ru' : locale;
  return new Intl.DateTimeFormat(intlLocale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

const ChatOrderCard = ({ order, href, showDate }: ChatOrderCardProps) => {
  const t = useTranslations();
  const locale = useLocale();

  if (!order) {
    return (
      <Box
        sx={{
          minWidth: 0,
          maxWidth: '100%',
          boxSizing: 'border-box',
          borderRadius: '8px',
          border: `1px solid ${hairline}`,
          backgroundColor: 'rgba(255, 255, 255, 0.75)',
          px: '10px',
          py: '7px',
          overflow: 'hidden',
        }}
      >
        <Typography
          sx={{
            color: chatMeta,
            fontSize: '13px',
            lineHeight: 1.35,
            fontStyle: 'italic',
          }}
        >
          {t('chatOrderUnavailable')}
        </Typography>
      </Box>
    );
  }

  const firstRawName = order.productNames[0];
  const firstProductName = firstRawName ? parseName(firstRawName, locale) : '';
  const extraCount =
    order.productNames.length > 1 ? order.productNames.length - 1 : 0;
  const formattedPrice = `${parseFloat(order.totalPrice).toFixed(2)} TMT`;
  const formattedDate = showDate
    ? formatOrderDate(order.createdAt, locale)
    : '';

  const card = (
    <Box
      sx={{
        minWidth: 0,
        maxWidth: '100%',
        boxSizing: 'border-box',
        borderRadius: '8px',
        border: `1px solid ${hairline}`,
        backgroundColor: '#fff',
        px: '10px',
        py: '8px',
        overflow: 'hidden',
        ...(href
          ? {
              transition:
                'border-color 150ms ease, background-color 150ms ease',
              '&:hover': {
                borderColor: navy,
                backgroundColor: 'rgba(32, 22, 110, 0.03)',
              },
            }
          : undefined),
      }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '6px',
          minWidth: 0,
        }}
      >
        <Typography
          sx={{
            color: navy,
            fontSize: '13px',
            fontWeight: 600,
            lineHeight: 1.3,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {t('chatOrderLabel', { number: order.orderNumber })}
        </Typography>
        <Box sx={{ flexShrink: 0, maxWidth: '100%' }}>
          <OrderStatusBadge status={order.status} />
        </Box>
      </Box>

      {order.customerName && (
        <Typography
          sx={{
            color: chatMeta,
            fontSize: '12px',
            lineHeight: 1.3,
            mt: '2px',
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {order.customerName}
        </Typography>
      )}

      {firstProductName && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            mt: '4px',
            minWidth: 0,
          }}
        >
          <Typography
            sx={{
              color: ink,
              fontSize: '13px',
              lineHeight: 1.35,
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {firstProductName}
          </Typography>
          {extraCount > 0 && (
            <Typography
              component="span"
              sx={{
                color: chatMeta,
                fontSize: '12px',
                fontWeight: 600,
                lineHeight: 1.35,
                flexShrink: 0,
                whiteSpace: 'nowrap',
              }}
            >
              +{extraCount}
            </Typography>
          )}
        </Box>
      )}

      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          mt: '4px',
          minWidth: 0,
        }}
      >
        <Typography
          sx={{
            color: ink,
            fontSize: '13px',
            fontWeight: 600,
            lineHeight: 1.3,
            whiteSpace: 'nowrap',
          }}
        >
          {formattedPrice}
        </Typography>
        {formattedDate && (
          <Typography
            sx={{
              color: chatMeta,
              fontSize: '12px',
              lineHeight: 1.3,
              whiteSpace: 'nowrap',
            }}
          >
            {formattedDate}
          </Typography>
        )}
      </Box>
    </Box>
  );

  if (href) {
    return (
      <Link
        href={href}
        style={{
          display: 'block',
          textDecoration: 'none',
          color: 'inherit',
          minWidth: 0,
          maxWidth: '100%',
        }}
      >
        {card}
      </Link>
    );
  }

  return card;
};

export default ChatOrderCard;
