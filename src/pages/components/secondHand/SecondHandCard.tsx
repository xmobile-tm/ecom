import { conditionKey } from '@/lib/secondHand/fields';
import type { SecondHandCard as SecondHandCardItem } from '@/lib/secondHand/types';
import {
  getProductMediaUrl,
  PRODUCT_IMAGE_FALLBACK,
} from '@/pages/lib/mediaUrls';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { linkPrefetchAllowed } from '@/pages/lib/prefetch';
import { secondHandClasses } from '@/styles/classMaps/secondHand';
import { fontClassName } from '@/styles/theme';
import { Box, Card, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

interface SecondHandCardProps {
  item: SecondHandCardItem;
}

export default function SecondHandCard({ item }: SecondHandCardProps) {
  const t = useTranslations();
  const platform = usePlatform();
  const classes = secondHandClasses.card;

  const prefetch = linkPrefetchAllowed() ? undefined : false;
  const imgSrc =
    getProductMediaUrl('bad', item.imgUrl) ?? PRODUCT_IMAGE_FALLBACK;
  const title = item.brandName ? `${item.brandName} ${item.model}` : item.model;

  const metaParts: string[] = [];
  if (item.storageGb != null) {
    metaParts.push(`${item.storageGb} GB`);
  }
  if (item.batteryHealth != null) {
    metaParts.push(t('secondHandBattery', { percent: item.batteryHealth }));
  }

  const isXmobile = item.seller === 'XMOBILE';
  const sellerText = isXmobile
    ? t('secondHandSoldByXmobile')
    : [t('secondHandPrivateSeller'), item.sellerCity]
        .filter(Boolean)
        .join(' · ');

  return (
    <Link
      href={`/second-hand/${item.slug}`}
      prefetch={prefetch}
      className={classes.link}
    >
      <Card elevation={0} className={classes.box[platform]}>
        <Box className={classes.imgBox[platform]}>
          <img
            src={imgSrc}
            alt={title}
            loading="lazy"
            decoding="async"
            className={classes.img}
            onError={(e) => {
              const el = e.currentTarget;
              el.onerror = null;
              el.src = PRODUCT_IMAGE_FALLBACK;
            }}
          />
        </Box>
        <Box className={classes.body[platform]}>
          <Typography
            className={`${fontClassName.className} ${classes.title[platform]}`}
          >
            {title}
          </Typography>

          {metaParts.length > 0 && (
            <Typography
              className={`${fontClassName.className} ${classes.meta[platform]}`}
            >
              {metaParts.join(' · ')}
            </Typography>
          )}

          <Typography
            className={`${fontClassName.className} ${classes.condition[platform]}`}
          >
            {t(conditionKey(item.condition))}
          </Typography>

          <Typography
            className={`${fontClassName.className} ${classes.price[platform]}`}
          >
            {item.priceTmt}
            <span className={classes.priceUnit[platform]}>{t('manat')}</span>
          </Typography>

          <Box
            className={`${fontClassName.className} ${classes.sellerBadgeBase} ${
              isXmobile ? classes.sellerXmobile : classes.sellerPrivate
            }`}
          >
            {sellerText}
          </Box>
        </Box>
      </Card>
    </Link>
  );
}
