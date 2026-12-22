import {
  PRODUCT_IMAGE_FALLBACK,
  productThumbnailUrl,
} from '@/pages/lib/mediaUrls';
import type { ChatProductRef } from '@/pages/lib/types';
import { parseName } from '@/pages/lib/utils';
import { chatError, chatMeta, fill, hairline, ink, navy } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';

export interface ChatProductCardProps {
  product: ChatProductRef | null;
  href?: string;
}

const ChatProductCard = ({ product, href }: ChatProductCardProps) => {
  const t = useTranslations();
  const locale = useLocale();
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (!product) {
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
          {t('chatProductUnavailable')}
        </Typography>
      </Box>
    );
  }

  const localizedName = parseName(product.name, locale);
  const initialSrc =
    productThumbnailUrl(product.imgUrl) ?? PRODUCT_IMAGE_FALLBACK;
  const imgSrc = failedSrc === initialSrc ? PRODUCT_IMAGE_FALLBACK : initialSrc;
  const formattedPrice =
    !product.outOfStock && product.price !== null && product.price !== undefined
      ? `${product.price.toFixed(2)} TMT`
      : null;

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
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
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
          width: 48,
          height: 48,
          minWidth: 48,
          flexShrink: 0,
          borderRadius: '6px',
          overflow: 'hidden',
          backgroundColor: fill,
          border: `1px solid ${hairline}`,
        }}
      >
        <img
          src={imgSrc}
          alt={localizedName}
          width={48}
          height={48}
          loading="lazy"
          draggable={false}
          onError={() => {
            if (imgSrc !== PRODUCT_IMAGE_FALLBACK) {
              setFailedSrc(initialSrc);
            }
          }}
          style={{
            display: 'block',
            width: 48,
            height: 48,
            objectFit: 'cover',
          }}
        />
      </Box>

      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
        }}
      >
        <Typography
          sx={{
            color: ink,
            fontSize: '13px',
            fontWeight: 500,
            lineHeight: 1.35,
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            wordBreak: 'break-word',
          }}
        >
          {localizedName}
        </Typography>

        {product.outOfStock && (
          <Typography
            sx={{
              color: chatError,
              fontSize: '12px',
              fontWeight: 600,
              lineHeight: 1.3,
              whiteSpace: 'nowrap',
            }}
          >
            {t('outOfStock')}
          </Typography>
        )}

        {formattedPrice && (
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

export default ChatProductCard;
