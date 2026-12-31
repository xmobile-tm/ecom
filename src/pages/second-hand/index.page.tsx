import {
  listBrandsInUse,
  listVisible,
  parseFilters,
} from '@/lib/secondHand/listings';
import type {
  SecondHandCard as SecondHandCardItem,
  SecondHandFilters as SecondHandFiltersType,
} from '@/lib/secondHand/types';
import Layout from '@/pages/components/Layout';
import SecondHandCard from '@/pages/components/secondHand/SecondHandCard';
import SecondHandFilters, {
  buildSecondHandHref,
  type SecondHandBrandOption,
} from '@/pages/components/secondHand/SecondHandFilters';
import ShopSwitch from '@/pages/components/secondHand/ShopSwitch';
import {
  BUSINESS_NAME,
  DEFAULT_LOCALE,
  LOCALE_TO_OG_LOCALE,
} from '@/pages/lib/constants';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { generateHreflangLinks, getCanonicalUrl } from '@/pages/lib/seo';
import type { PageSeoData } from '@/pages/lib/types';
import { secondHandClasses } from '@/styles/classMaps/secondHand';
import { fontClassName } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import { ChevronLeft, ChevronRight, Info, SearchX } from 'lucide-react';
import type { GetServerSideProps } from 'next';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

interface SecondHandListPageProps {
  items: SecondHandCardItem[];
  total: number;
  pageCount: number;
  filters: SecondHandFiltersType;
  brands: SecondHandBrandOption[];
}

function serializeFilters(
  filters: SecondHandFiltersType,
): SecondHandFiltersType {
  const clean: SecondHandFiltersType = {
    sort: filters.sort,
    page: filters.page,
  };
  if (filters.device !== undefined) clean.device = filters.device;
  if (filters.brandId !== undefined) clean.brandId = filters.brandId;
  if (filters.condition !== undefined) clean.condition = filters.condition;
  if (filters.seller !== undefined) clean.seller = filters.seller;
  if (filters.minPrice !== undefined) clean.minPrice = filters.minPrice;
  if (filters.maxPrice !== undefined) clean.maxPrice = filters.maxPrice;
  return clean;
}

export const getServerSideProps: GetServerSideProps = async (context) => {
  const locale = context.locale ?? DEFAULT_LOCALE;
  const messages = (await import(`../../i18n/${locale}.json`)).default;

  const filters = serializeFilters(parseFilters(context.query));
  const [{ items, total, pageCount }, brands] = await Promise.all([
    listVisible(filters),
    listBrandsInUse(),
  ]);

  const title = messages.secondHandPageTitle.replace(
    '{businessName}',
    BUSINESS_NAME,
  );
  const description = messages.secondHandPageDescription.replace(
    '{businessName}',
    BUSINESS_NAME,
  );

  const seoData: PageSeoData = {
    title,
    description,
    canonicalUrl: getCanonicalUrl(locale, 'second-hand'),
    hreflangLinks: generateHreflangLinks('second-hand'),
    ogTitle: title,
    ogDescription: description,
    ogLocale:
      LOCALE_TO_OG_LOCALE[locale as keyof typeof LOCALE_TO_OG_LOCALE] ||
      'ru_RU',
    noIndex: Object.keys(context.query).length > 0,
  };

  return {
    props: {
      items,
      total,
      pageCount,
      filters,
      brands,
      messages,
      seoData,
    },
  };
};

export default function SecondHandListPage({
  items,
  pageCount,
  filters,
  brands,
}: SecondHandListPageProps) {
  const t = useTranslations();
  const platform = usePlatform();
  const classes = secondHandClasses.list;

  const hasPrev = filters.page > 1;
  const hasNext = filters.page < pageCount;
  const showPagination = pageCount > 1 || filters.page > 1;

  return (
    <Layout>
      <Box className={classes.page[platform]}>
        {platform === 'mobile' && (
          <Box className={classes.switchWrap}>
            <ShopSwitch active="secondHand" />
          </Box>
        )}

        <Box className={classes.header[platform]}>
          <Typography
            component="h1"
            className={`${fontClassName.className} ${classes.title[platform]}`}
          >
            {t('secondHand')}
          </Typography>
        </Box>

        <Box role="note" className={classes.notice}>
          <Info className={classes.noticeIcon} />
          <Typography
            className={`${fontClassName.className} min-w-0 text-inherit text-[13px] leading-snug`}
          >
            {t('secondHandListNotice')}
          </Typography>
        </Box>

        <SecondHandFilters filters={filters} brands={brands} />

        {items.length > 0 ? (
          <>
            <Box className={classes.grid[platform]}>
              {items.map((item) => (
                <SecondHandCard key={item.slug} item={item} />
              ))}
            </Box>

            {showPagination && (
              <nav aria-label={t('page')} className={classes.pagination}>
                {hasPrev ? (
                  <Link
                    href={buildSecondHandHref(filters, filters.page - 1)}
                    className={`${fontClassName.className} ${classes.pageButton}`}
                  >
                    <ChevronLeft className="h-4 w-4 shrink-0" />
                    <span>{t('secondHandPrevPage')}</span>
                  </Link>
                ) : (
                  <span
                    aria-disabled="true"
                    className={`${fontClassName.className} ${classes.pageButtonDisabled}`}
                  >
                    <ChevronLeft className="h-4 w-4 shrink-0" />
                    <span>{t('secondHandPrevPage')}</span>
                  </span>
                )}

                <span
                  className={`${fontClassName.className} ${classes.pageIndicator}`}
                >
                  {`${t('page')} ${filters.page} ${t('of')} ${Math.max(1, pageCount)}`}
                </span>

                {hasNext ? (
                  <Link
                    href={buildSecondHandHref(filters, filters.page + 1)}
                    className={`${fontClassName.className} ${classes.pageButton}`}
                  >
                    <span>{t('secondHandNextPage')}</span>
                    <ChevronRight className="h-4 w-4 shrink-0" />
                  </Link>
                ) : (
                  <span
                    aria-disabled="true"
                    className={`${fontClassName.className} ${classes.pageButtonDisabled}`}
                  >
                    <span>{t('secondHandNextPage')}</span>
                    <ChevronRight className="h-4 w-4 shrink-0" />
                  </span>
                )}
              </nav>
            )}
          </>
        ) : (
          <Box className={classes.empty}>
            <Box className={classes.emptyIconWrap}>
              <SearchX className="h-7 w-7" />
            </Box>
            <Typography
              className={`${fontClassName.className} ${classes.emptyTitle}`}
            >
              {t('secondHandEmpty')}
            </Typography>
            <Link
              href="/second-hand"
              className={`${fontClassName.className} ${classes.clearLink}`}
            >
              {t('secondHandClearFilters')}
            </Link>
          </Box>
        )}
      </Box>
    </Layout>
  );
}
