import { SITE_URL } from '@/lib/ApiEndpoints';
import {
  conditionHintKey,
  conditionKey,
  defectKey,
  DETAIL_FIELDS,
  fieldKey,
  formatDetail,
  includedKey,
  repairedKey,
  waterKey,
} from '@/lib/secondHand/fields';
import { getVisibleBySlug } from '@/lib/secondHand/listings';
import type { SecondHandItem } from '@/lib/secondHand/types';
import Layout from '@/pages/components/Layout';
import ProductImageGallery from '@/pages/components/ProductImageGallery';
import ProductImageLightbox from '@/pages/components/ProductImageLightbox';
import SellerBox from '@/pages/components/secondHand/SellerBox';
import {
  BUSINESS_NAME,
  DEFAULT_LOCALE,
  LOCALE_TO_OG_LOCALE,
} from '@/pages/lib/constants';
import {
  getAbsoluteProductMediaUrl,
  getProductMediaUrl,
  tierForProductGallery,
} from '@/pages/lib/mediaUrls';
import { useNetworkContext } from '@/pages/lib/NetworkContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { generateHreflangLinks, getCanonicalUrl } from '@/pages/lib/seo';
import type { PageSeoData } from '@/pages/lib/types';
import { secondHandClasses } from '@/styles/classMaps/secondHand';
import { fontClassName } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import { ArrowLeft } from 'lucide-react';
import type { GetServerSideProps } from 'next';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useMemo, useState } from 'react';

interface SecondHandItemPageProps {
  item: SecondHandItem;
}

function formatPostedDate(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const ashgabat = new Date(ms + 5 * 60 * 60 * 1000);
  const day = String(ashgabat.getUTCDate()).padStart(2, '0');
  const month = String(ashgabat.getUTCMonth() + 1).padStart(2, '0');
  const year = ashgabat.getUTCFullYear();
  return `${day}.${month}.${year}`;
}

export const getServerSideProps: GetServerSideProps = async (context) => {
  const slug =
    typeof context.params?.slug === 'string' ? context.params.slug : '';
  const item = slug ? await getVisibleBySlug(slug) : null;

  if (!item) {
    return { notFound: true };
  }

  const locale = context.locale ?? DEFAULT_LOCALE;
  const messages = (await import(`../../i18n/${locale}.json`)).default;

  const itemTitle = item.brandName
    ? `${item.brandName} ${item.model}`
    : item.model;
  const title = `${itemTitle} | ${BUSINESS_NAME}`;
  const conditionLabel = messages[conditionKey(item.condition)] ?? '';
  const sellerLabel =
    item.seller === 'XMOBILE'
      ? messages.secondHandSoldByXmobile ?? ''
      : messages.secondHandPrivateSeller ?? '';
  const description = [
    itemTitle,
    `${item.priceTmt} ${messages.manat ?? 'TMT'}`,
    conditionLabel,
    sellerLabel,
  ]
    .filter(Boolean)
    .join(' · ');

  const itemPath = `second-hand/${item.slug}`;
  const ogImage = item.imgUrls[0]
    ? getAbsoluteProductMediaUrl(SITE_URL, 'good', item.imgUrls[0])
    : undefined;

  const seoData: PageSeoData = {
    title,
    description,
    canonicalUrl: getCanonicalUrl(locale, itemPath),
    hreflangLinks: generateHreflangLinks(itemPath),
    ogTitle: title,
    ogDescription: description,
    ogLocale:
      LOCALE_TO_OG_LOCALE[locale as keyof typeof LOCALE_TO_OG_LOCALE] ||
      'ru_RU',
    ...(ogImage ? { ogImage } : {}),
    noIndex: false,
  };

  return {
    props: {
      item,
      messages,
      seoData,
    },
  };
};

export default function SecondHandItemPage({ item }: SecondHandItemPageProps) {
  const t = useTranslations();
  const router = useRouter();
  const platform = usePlatform();
  const { network } = useNetworkContext();
  const classes = secondHandClasses.detail;

  const [imageIndex, setImageIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    setImageIndex(0);
    setLightboxOpen(false);
  }, [item.slug]);

  const itemTitle = item.brandName
    ? `${item.brandName} ${item.model}`
    : item.model;

  const displayImgUrls = useMemo(() => {
    const tier = tierForProductGallery(network);
    return item.imgUrls
      .map((name) => getProductMediaUrl(tier, name))
      .filter((url): url is string => Boolean(url));
  }, [item.imgUrls, network]);

  const fullImgUrls = useMemo(
    () =>
      item.imgUrls
        .map((name) => getProductMediaUrl('original', name))
        .filter((url): url is string => Boolean(url)),
    [item.imgUrls],
  );

  const detailRows = useMemo(() => {
    const rows: { key: string; label: string; value: string }[] = [];
    const fields = DETAIL_FIELDS[item.device] ?? [];

    fields.forEach((field) => {
      if (!Object.prototype.hasOwnProperty.call(item.details, field.key)) {
        return;
      }
      const value = item.details[field.key];
      if (value === undefined || value === null || value === '') return;
      rows.push({
        key: field.key,
        label: t(fieldKey(field.key)),
        value: formatDetail(field, value, t),
      });
    });

    if (item.color) {
      rows.push({
        key: 'color',
        label: t('color'),
        value: item.color,
      });
    }

    rows.push({
      key: 'repaired',
      label: t('secondHandRepaired'),
      value: t(repairedKey(item.repaired)),
    });

    rows.push({
      key: 'waterDamage',
      label: t('secondHandWaterDamage'),
      value: t(waterKey(item.waterDamage)),
    });

    return rows;
  }, [
    item.device,
    item.details,
    item.color,
    item.repaired,
    item.waterDamage,
    t,
  ]);

  const handleLightboxOpen = (index: number) => {
    if (!displayImgUrls[index]) return;
    setImageIndex(index);
    setLightboxOpen(true);
  };

  return (
    <Layout handleHeaderBackButton={() => router.push('/second-hand')}>
      <Box className={classes.page[platform]}>
        <Link
          href="/second-hand"
          className={`${fontClassName.className} ${classes.backLink}`}
        >
          <ArrowLeft className={classes.backIcon} />
          <span>{t('secondHand')}</span>
        </Link>

        <Box className={classes.mainGrid[platform]}>
          <Box className={classes.galleryCol[platform]}>
            {displayImgUrls.length > 0 && (
              <ProductImageGallery
                displayImgUrls={displayImgUrls}
                altText={itemTitle}
                selectedIndex={imageIndex}
                onSelect={setImageIndex}
                onExpand={handleLightboxOpen}
              />
            )}
          </Box>

          <Box className={classes.infoCol[platform]}>
            <Box className="flex flex-col gap-2">
              <Typography
                component="h1"
                className={`${fontClassName.className} ${classes.title[platform]}`}
              >
                {itemTitle}
              </Typography>

              <Box className={classes.priceRow}>
                <Typography
                  className={`${fontClassName.className} ${classes.price[platform]} ${
                    item.isSold ? classes.priceSold : ''
                  }`}
                >
                  {item.priceTmt}
                </Typography>
                <Typography
                  className={`${fontClassName.className} ${classes.priceUnit}`}
                >
                  {t('manat')}
                </Typography>
              </Box>
            </Box>

            <Box className={classes.conditionCard}>
              <Typography
                className={`${fontClassName.className} ${classes.conditionLabel}`}
              >
                {t('secondHandCondition')}
              </Typography>
              <Typography
                className={`${fontClassName.className} ${classes.conditionValue}`}
              >
                {t(conditionKey(item.condition))}
              </Typography>
              <Typography
                className={`${fontClassName.className} ${classes.conditionHint}`}
              >
                {t(conditionHintKey(item.condition))}
              </Typography>
            </Box>

            {platform === 'mobile' && (
              <Box className={classes.sellerCol.mobile}>
                <SellerBox item={item} title={itemTitle} />
              </Box>
            )}

            <Box className={classes.section}>
              <Typography
                component="h2"
                className={`${fontClassName.className} ${classes.sectionTitle}`}
              >
                {t('secondHandDetails')}
              </Typography>
              <dl className={classes.detailsList}>
                {detailRows.map((row) => (
                  <Box key={row.key} className={classes.detailRow}>
                    <dt
                      className={`${fontClassName.className} ${classes.detailKey}`}
                    >
                      {row.label}
                    </dt>
                    <dd
                      className={`${fontClassName.className} ${classes.detailVal}`}
                    >
                      {row.value}
                    </dd>
                  </Box>
                ))}
              </dl>
            </Box>

            <Box className={classes.section}>
              <Typography
                component="h2"
                className={`${fontClassName.className} ${classes.sectionTitle}`}
              >
                {t('secondHandDefects')}
              </Typography>
              {item.defects.length > 0 ? (
                <Box className={classes.chipList}>
                  {item.defects.map((defect) => (
                    <span
                      key={defect}
                      className={`${fontClassName.className} ${classes.defectChip}`}
                    >
                      {t(defectKey(defect))}
                    </span>
                  ))}
                </Box>
              ) : (
                <Typography
                  className={`${fontClassName.className} ${classes.noDefects}`}
                >
                  {t('secondHandNoDefects')}
                </Typography>
              )}
            </Box>

            {item.included.length > 0 && (
              <Box className={classes.section}>
                <Typography
                  component="h2"
                  className={`${fontClassName.className} ${classes.sectionTitle}`}
                >
                  {t('secondHandIncluded')}
                </Typography>
                <Box className={classes.chipList}>
                  {item.included.map((inc) => (
                    <span
                      key={inc}
                      className={`${fontClassName.className} ${classes.includedChip}`}
                    >
                      {t(includedKey(inc))}
                    </span>
                  ))}
                </Box>
              </Box>
            )}

            {item.note && (
              <Box className={classes.section}>
                <Typography
                  component="h2"
                  className={`${fontClassName.className} ${classes.sectionTitle}`}
                >
                  {t('secondHandNote')}
                </Typography>
                <Typography
                  className={`${fontClassName.className} ${classes.noteText}`}
                >
                  {item.note}
                </Typography>
              </Box>
            )}

            <Typography
              className={`${fontClassName.className} ${classes.postedDate}`}
            >
              {t('secondHandPosted', {
                date: formatPostedDate(item.createdAt),
              })}
            </Typography>
          </Box>

          {platform === 'web' && (
            <Box className={classes.sellerCol.web}>
              <SellerBox item={item} title={itemTitle} />
            </Box>
          )}
        </Box>
      </Box>

      {displayImgUrls.length > 0 && (
        <ProductImageLightbox
          open={lightboxOpen}
          onClose={() => setLightboxOpen(false)}
          previewUrls={displayImgUrls}
          fullUrls={fullImgUrls}
          index={imageIndex}
          onIndexChange={setImageIndex}
          altText={itemTitle}
        />
      )}
    </Layout>
  );
}
