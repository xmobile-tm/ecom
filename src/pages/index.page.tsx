import AppDownloadBanner from '@/pages/components/AppDownloadBanner';
import EndlessFeed from '@/pages/components/EndlessFeed';
import HomeBrandChips from '@/pages/components/HomeBrandChips';
import HomePromoTile from '@/pages/components/HomePromoTile';
import Layout from '@/pages/components/Layout';
import PopularCategoriesSection, {
  CategoryImage,
} from '@/pages/components/PopularCategoriesSection';
import ProductCard from '@/pages/components/ProductCard';
import PromoBannerSection from '@/pages/components/PromoBannerSection';
import SecondHandCard from '@/pages/components/secondHand/SecondHandCard';
import ShopSwitch from '@/pages/components/secondHand/ShopSwitch';
import { fetchProducts, ProductFeedRequest } from '@/pages/lib/apis';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { isSecureRequest } from '@/pages/api/utils/requestScheme';
import {
  BUSINESS_NAME,
  COOKIE_EXPIRY_SECONDS,
  DEFAULT_LOCALE,
  HOME_BRAND_QUERY_KEY,
  HOME_NEW_PER_CATEGORY,
  HOME_NEW_PRODUCTS,
  HOME_RECOMMENDED_PRODUCTS,
  HOME_SALE_PRODUCTS_MOBILE,
  HOME_SALE_PRODUCTS_WEB,
  LOCALE_COOKIE_NAME,
  LOCALE_TO_OG_LOCALE,
  SORT_OPTIONS,
} from '@/pages/lib/constants';
import {
  isCrawler,
  isSupportedLocale,
  Locale,
  localeFromAcceptLanguage,
  localeFromCountry,
  localizedPath,
} from '@/lib/localeDetection';
import { useBrandProducts } from '@/pages/lib/hooks/useBrandProducts';
import { useHomeSearch } from '@/pages/lib/hooks/useHomeSearch';
import { useImagelessProducts } from '@/pages/lib/hooks/useImagelessProducts';
import { usePricelessProducts } from '@/pages/lib/hooks/usePricelessProducts';
import { reportSaleAvailability } from '@/pages/lib/hooks/useSaleAvailability';
import { reportSecondHandCount } from '@/pages/lib/hooks/useSecondHandCount';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { readSearchKeyword } from '@/pages/lib/productSearch';
import { useProductContext } from '@/pages/lib/ProductContext';
import {
  generateHreflangLinks,
  generateLocalBusinessSchema,
  generateOrganizationSchema,
  generateWebSiteSchema,
  getCanonicalUrl,
} from '@/pages/lib/seo';
import {
  ExtendedProduct,
  PageSeoData,
  StorefrontBanner,
} from '@/pages/lib/types';
import { parseName } from '@/pages/lib/utils';
import { getHomeBrands, HomeBrand } from '@/lib/homeBrands';
import { getHomeNewProductCategoryIds } from '@/lib/homeNewProducts';
import { mixNewProducts } from '@/lib/mixNewProducts';
import { getStorefrontBanners } from '@/lib/promoBanners';
import { listVisible } from '@/lib/secondHand/listings';
import type { SecondHandCard as SecondHandCardItem } from '@/lib/secondHand/types';
import { homePageClasses } from '@/styles/classMaps';
import { buttonClasses } from '@/styles/classMaps/components/button';
import { fontClassName } from '@/styles/theme';
import { ProductGridSkeleton } from '@/pages/components/SkeletonLoader';
import { Box, ButtonBase, Typography } from '@mui/material';
import { Product } from '@prisma/client';
import cookie, { serialize } from 'cookie';
import geoip from 'geoip-lite';
import {
  ArrowRight,
  Banknote,
  Flame,
  Headset,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import {
  GetServerSideProps,
  GetServerSidePropsContext,
  InferGetServerSidePropsType,
} from 'next';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useMemo } from 'react';
import type { ParsedUrlQuery } from 'querystring';

const web = homePageClasses.web;

// Web shows the two newest products as promo tiles beside the hero, so the
// newest list is fetched with room for them on top of a full section.
const HOME_PROMO_TILES = 2;

// Each section's "view all" opens the catalog in the same order, which keeps
// going past what home had room for. Recommended's lists only the picks.
const RECOMMENDED_LISTING_HREF = `/product?recommended=1&sortBy=${SORT_OPTIONS.RECOMMENDED}`;
const NEWEST_LISTING_HREF = `/product?sortBy=${SORT_OPTIONS.NEWEST}`;
const SALE_LISTING_HREF = '/sale';
// Staff only; see ProductGridContent.
const IMAGELESS_LISTING_HREF = '/product?imageless=1';
const PRICELESS_LISTING_HREF = '/product?priceless=1&inStock=1';

/** GeoIP's locale for the visitor's address, or null if it can't tell. */
function localeFromIp(req: GetServerSidePropsContext['req']): Locale | null {
  let ip =
    req.headers['x-real-ip'] ||
    req.headers['x-forwarded-for'] ||
    req.socket.remoteAddress;
  if (Array.isArray(ip)) {
    [ip] = ip;
  }
  // X-Forwarded-For is "client, proxy1, proxy2"; geoip wants one address.
  ip = ip?.split(',')[0].trim();
  if (!ip) return null;
  try {
    const geo = geoip.lookup(ip);
    return geo ? localeFromCountry(geo.country) : null;
  } catch (error) {
    console.error('GeoIP lookup failed:', error);
    return null;
  }
}

// getServerSideProps because we want to fetch the categories from the server on every request
export const getServerSideProps: GetServerSideProps = (async (context) => {
  let messages = {};
  const { req } = context;
  const cookieLocale =
    cookie.parse(req.headers.cookie ?? '')[LOCALE_COOKIE_NAME] ?? null;
  const routeLocale = context.locale ?? DEFAULT_LOCALE;
  const picked = isSupportedLocale(cookieLocale) ? cookieLocale : null;

  // In production nginx already applied the cookie, the browser's language and
  // the link's (xmobile-tm/infra, ecom/nginx). Only full page loads from
  // people are redirected: client navigations keep the visitor's language, and
  // a crawler must index each home as the language its URL names.
  //  - The pick is applied here again, so home still honours it when nginx
  //    lacks the snippet (staging or dev).
  //    Behind nginx it already matches and this does nothing.
  //  - GeoIP is the last guess and lives here, as it needs the GeoIP database:
  //    plain `/`, no pick, and a browser language we don't ship.
  if (!req.headers['x-nextjs-data'] && !isCrawler(req.headers['user-agent'])) {
    let wanted: Locale | null = picked;
    if (
      !wanted &&
      context.locale === context.defaultLocale &&
      localeFromAcceptLanguage(req.headers['accept-language']) == null
    ) {
      wanted = localeFromIp(req);
    }
    if (wanted && wanted !== routeLocale) {
      return {
        redirect: {
          destination: localizedPath(wanted, context.resolvedUrl),
          permanent: false,
        },
      };
    }
  }

  // Only refresh a locale the user (or the native wrapper) actually chose.
  // Persisting a GeoIP guess would make it indistinguishable from a real
  // choice and pin that visitor to the guess for the next ten years.
  if (picked) {
    context.res.setHeader(
      'Set-Cookie',
      serialize(LOCALE_COOKIE_NAME, picked, {
        // Staging runs a production build over plain HTTP, where a Secure
        // cookie is silently discarded -- follow the real request scheme.
        secure: isSecureRequest(context.req),
        path: '/',
        sameSite: 'lax',
        maxAge: COOKIE_EXPIRY_SECONDS,
      }),
    );
  }

  try {
    messages = (await import(`../i18n/${routeLocale}.json`)).default;
  } catch {
    messages = (await import(`../i18n/${DEFAULT_LOCALE}.json`)).default;
  }

  // SEO tags follow routeLocale so they match title/description strings from messages.
  const t = messages as Record<string, string>;
  const businessName = BUSINESS_NAME;

  const titleTemplate = t.homeIndexTitle;
  const descriptionTemplate = t.homeIndexDescription;
  const title = titleTemplate.replace('{businessName}', businessName);
  const description = descriptionTemplate.replace(
    '{businessName}',
    businessName,
  );

  const seoData = {
    title,
    description,
    canonicalUrl: getCanonicalUrl(routeLocale, ''), // Root path
    hreflangLinks: generateHreflangLinks(''), // Root path
    ogTitle: title,
    ogDescription: description,
    ogType: 'website',
    ogLocale:
      LOCALE_TO_OG_LOCALE[routeLocale as keyof typeof LOCALE_TO_OG_LOCALE] ||
      'ru_RU',
    organizationJsonLd: generateOrganizationSchema(),
    websiteJsonLd: generateWebSiteSchema(),
    localBusinessJsonLd: generateLocalBusinessSchema(),
  };

  let banners: StorefrontBanner[] = [];
  try {
    banners = await getStorefrontBanners(routeLocale);
  } catch (error) {
    console.error('Failed to load promo banners:', error);
  }

  // The admin-picked and the newest in-stock products, rendered on the server
  // so their links are in the raw HTML. With a term in the URL (back from a
  // product opened from home results) the results are what's on screen, so
  // seed those too and save the client its own round-trip. The sections still
  // load: clearing the search is a shallow route change, so nothing would fetch
  // them afterwards. Each failure stays its own for the same reason: the client
  // refetches a missing search, but never a missing section.
  const searchTerm = readSearchKeyword(context.query);
  const productLocale = routeLocale;
  // The brand in the URL is seeded too, but only if it is one of the chips
  // shown, so a stale or made-up id costs no query. Brands load first because
  // they gate that seed; a failure leaves the strip empty, not the page broken.
  // The popular categories load alongside for the same reason: each gets its
  // own newest fetch below, and a failure leaves the plain newest row.
  const [brands, newProductCategoryIds] = await Promise.all([
    getHomeBrands().catch((error): HomeBrand[] => {
      console.error('Failed to load brands:', error);
      return [];
    }),
    getHomeNewProductCategoryIds().catch((error): string[] => {
      console.error('Failed to load new products categories:', error);
      return [];
    }),
  ]);
  const rawBrand = context.query[HOME_BRAND_QUERY_KEY];
  const brandParam = Array.isArray(rawBrand) ? rawBrand[0] : rawBrand;
  const brandId = brands.find((brand) => brand.id === brandParam)?.id ?? null;
  // The newest row leaves out picks so no card appears in both sections; a
  // pick past the recommended row's cap still shows in its "view all".
  const [
    initialProducts,
    recommendedProducts,
    results,
    brandProducts,
    saleProducts,
    newProductGroups,
    secondHandResult,
  ] = await Promise.all([
    fetchProducts({
      page: 1,
      locale: productLocale,
      inStock: true,
      recommended: false,
      sortBy: SORT_OPTIONS.NEWEST,
      limit: HOME_NEW_PRODUCTS + HOME_PROMO_TILES,
    }).catch((error): ExtendedProduct[] => {
      console.error('Failed to load initial products:', error);
      return [];
    }),
    fetchProducts({
      page: 1,
      locale: productLocale,
      inStock: true,
      recommended: true,
      sortBy: SORT_OPTIONS.RECOMMENDED,
      limit: HOME_RECOMMENDED_PRODUCTS,
    }).catch((error): ExtendedProduct[] => {
      console.error('Failed to load recommended products:', error);
      return [];
    }),
    searchTerm
      ? fetchProducts({
          page: 1,
          searchKeyword: searchTerm,
          locale: productLocale,
        }).catch((error): null => {
          console.error('Failed to load search results:', error);
          return null;
        })
      : null,
    brandId
      ? fetchProducts({
          page: 1,
          brandIds: [brandId],
          inStock: true,
          sortBy: SORT_OPTIONS.RECOMMENDED,
          limit: HOME_RECOMMENDED_PRODUCTS,
          locale: productLocale,
        }).catch((error): null => {
          console.error('Failed to load brand products:', error);
          return null;
        })
      : null,
    // Products on sale stay in the rows below too. null (failed) is told
    // apart from [] (nothing on sale), which hides the header's sale link.
    fetchProducts({
      page: 1,
      locale: productLocale,
      sale: true,
      sortBy: SORT_OPTIONS.DISCOUNT,
      // One past the section, to learn whether there is more to view.
      limit: HOME_SALE_PRODUCTS_WEB + 1,
    }).catch((error): null => {
      console.error('Failed to load products on sale:', error);
      return null;
    }),
    // The newest of each popular category, for the new products row to take
    // turns between. Room for the promo tiles on top, which skip their cards.
    Promise.all(
      newProductCategoryIds.map((categoryId) =>
        fetchProducts({
          page: 1,
          locale: productLocale,
          categoryIds: [categoryId],
          inStock: true,
          recommended: false,
          sortBy: SORT_OPTIONS.NEWEST,
          limit: HOME_NEW_PER_CATEGORY + HOME_PROMO_TILES,
        }).catch((error): ExtendedProduct[] => {
          console.error('Failed to load a category’s new products:', error);
          return [];
        }),
      ),
    ),
    listVisible({ sort: 'newest', page: 1 }).catch((error): null => {
      console.error('Failed to load second-hand listings:', error);
      return null;
    }),
  ]);
  const hasMoreSale = (saleProducts?.length ?? 0) > HOME_SALE_PRODUCTS_WEB;
  const initialSearch = results ? { term: searchTerm, results } : null;
  const initialBrand =
    brandId && brandProducts ? { brandId, products: brandProducts } : null;
  const secondHand = secondHandResult
    ? {
        items: secondHandResult.items.slice(0, 10),
        total: secondHandResult.total,
      }
    : null;

  return {
    props: {
      messages,
      seoData,
      banners,
      initialProducts,
      newProductGroups,
      recommendedProducts,
      initialSearch,
      brands,
      initialBrand,
      saleProducts: saleProducts?.slice(0, HOME_SALE_PRODUCTS_WEB) ?? null,
      hasMoreSale,
      secondHand,
    },
  };
}) satisfies GetServerSideProps<{
  seoData: PageSeoData;
  banners: StorefrontBanner[];
  initialProducts: Product[];
  newProductGroups: ExtendedProduct[][];
  recommendedProducts: Product[];
  initialSearch: { term: string; results: ExtendedProduct[] } | null;
  brands: HomeBrand[];
  initialBrand: { brandId: string; products: ExtendedProduct[] } | null;
  saleProducts: ExtendedProduct[] | null;
  hasMoreSale: boolean;
  secondHand: { items: SecondHandCardItem[]; total: number } | null;
}>;

/** A mobile section's title row, with its way on to the full catalog. */
function MobileSectionHead({ title, href }: { title: string; href?: string }) {
  const t = useTranslations();
  return (
    <Box className={homePageClasses.mobileSectionHead}>
      <Typography
        component="h2"
        className={`${fontClassName.className} ${homePageClasses.newProductsTitle.mobile}`}
      >
        {title}
      </Typography>
      {href && (
        <Link
          href={href}
          className={`${fontClassName.className} ${homePageClasses.mobileViewAll}`}
        >
          {t('viewAll')}
          <ArrowRight size={14} />
        </Link>
      )}
    </Box>
  );
}

/** Phones show fewer sale cards than were fetched for desktop. */
const saleCap = (platform: 'web' | 'mobile') =>
  platform === 'web' ? HOME_SALE_PRODUCTS_WEB : HOME_SALE_PRODUCTS_MOBILE;

/** The products on sale, set apart on a tinted panel. */
function SaleSection({
  products,
  hasMore,
  platform,
}: {
  products: Product[];
  /** Whether more are on sale than were fetched, so there's more to view. */
  hasMore: boolean;
  platform: 'web' | 'mobile';
}) {
  const t = useTranslations();
  const sale = homePageClasses.sale;
  const cap = saleCap(platform);
  const shown = products.slice(0, cap);
  const showViewAll = hasMore || products.length > cap;
  return (
    <Box component="section" className={sale.panel[platform]}>
      <Box className={sale.headRow}>
        <Link href={SALE_LISTING_HREF} className={sale.head}>
          <Box className={sale.icon[platform]} aria-hidden>
            <Flame className={sale.flame} />
          </Box>
          <Box className="min-w-0">
            <Typography
              component="h2"
              className={`${fontClassName.className} ${sale.title[platform]}`}
            >
              {t('onSaleProducts')}
            </Typography>
            <Typography
              className={`${fontClassName.className} ${sale.subtitle[platform]}`}
            >
              {t('saleHint')}
            </Typography>
          </Box>
        </Link>
        {showViewAll && (
          <Link
            href={SALE_LISTING_HREF}
            className={`${fontClassName.className} ${sale.viewAll[platform]}`}
          >
            {t('viewAll')}
            <ArrowRight size={platform === 'web' ? 16 : 14} />
          </Link>
        )}
      </Box>
      <Box
        className={
          platform === 'web'
            ? web.productGrid
            : homePageClasses.newProductsBox.mobile
        }
      >
        {shown.map((product) => (
          <ProductCard
            product={product}
            key={product.id}
            cartProps={{ cartAction: 'add' }}
          />
        ))}
      </Box>
    </Box>
  );
}

/** Retry prompt for a section whose fetch failed. */
function LoadFailure({
  onRetry,
  platform,
}: {
  onRetry: () => void;
  platform: 'web' | 'mobile';
}) {
  const t = useTranslations();
  return (
    <Box className="text-center">
      <Typography
        className={`${fontClassName.className} ${homePageClasses.web.emptyText}`}
      >
        {t('searchLoadError')}
      </Typography>
      <Box className="mt-4 mx-auto max-w-[280px]">
        <ButtonBase
          disableRipple
          onClick={onRetry}
          className={`${fontClassName.className} ${buttonClasses.primary[platform]}`}
        >
          {t('tryAgain')}
        </ButtonBase>
      </Box>
    </Box>
  );
}

export default function Home({
  banners,
  initialProducts,
  newProductGroups,
  recommendedProducts,
  initialSearch,
  brands,
  initialBrand,
  saleProducts,
  hasMoreSale,
  secondHand,
}: InferGetServerSidePropsType<typeof getServerSideProps>) {
  const router = useRouter();
  const platform = usePlatform();
  const t = useTranslations();
  const { categories } = useCategoryContext();
  const { setProducts: setContextProducts } = useProductContext();
  const products: ExtendedProduct[] = initialProducts ?? [];
  const recommended: Product[] = recommendedProducts ?? [];
  const onSale: Product[] = saleProducts ?? [];
  const secondHandItems: SecondHandCardItem[] = secondHand?.items ?? [];
  // Home already knows whether anything is on sale; share it so the header
  // needn't ask.
  useEffect(() => {
    if (saleProducts) reportSaleAvailability(saleProducts.length > 0);
  }, [saleProducts]);
  useEffect(() => {
    if (secondHand) reportSecondHandCount(secondHand.total);
  }, [secondHand]);
  // A header search on home stays on home: the results replace the banner and
  // sections, and clearing the field brings them back. The term is read from
  // home's URL (see HOME_PATHNAME), so back from a product restores them.
  const searchTerm = readSearchKeyword(router.query);
  const search = useHomeSearch(searchTerm, router.locale, initialSearch);
  // Staff only: what still needs a photo or a price, above the picks (null for others).
  const imageless = useImagelessProducts(router.locale);
  const priceless = usePricelessProducts(router.locale);
  // Staff-only sections, in the order they appear.
  const staffSections = [
    {
      list: imageless,
      title: imageless && `${t('imagelessProducts')} (${imageless.total})`,
      hint: t('imagelessProductsHint'),
      href: IMAGELESS_LISTING_HREF,
    },
    {
      list: priceless,
      title: priceless && `${t('pricelessProducts')} (${priceless.total})`,
      hint: t('pricelessProductsHint'),
      href: PRICELESS_LISTING_HREF,
    },
  ].filter(({ list }) => list != null && list.products.length > 0);
  const searchTitle = t('searchResultsFor', { keyword: searchTerm });
  const searchFailure = (
    <LoadFailure onRetry={search.retry} platform={platform} />
  );

  // The brand picked on mobile lives in the URL so back from a product keeps
  // it; an id that isn't one of the chips counts as no pick.
  const brandParam = router.query[HOME_BRAND_QUERY_KEY];
  const selectedBrand =
    (brands as HomeBrand[]).find(
      (brand) =>
        brand.id === (Array.isArray(brandParam) ? brandParam[0] : brandParam),
    ) ?? null;
  const brandProducts = useBrandProducts(
    selectedBrand?.id ?? null,
    router.locale,
    initialBrand,
  );
  const selectBrand = (id: string | null) => {
    const query: ParsedUrlQuery = { ...router.query };
    if (id) query[HOME_BRAND_QUERY_KEY] = id;
    else delete query[HOME_BRAND_QUERY_KEY];
    router.replace({ pathname: router.pathname, query }, undefined, {
      shallow: true,
    });
  };

  // Web "Shop by category" row (spec 1357-1366): real top-level categories,
  // admin-flagged popular ones first, capped at the design's 8 tiles.
  const webCategories = useMemo(() => {
    const topLevel = categories.filter(
      (cat) => cat.predecessorId == null && cat.deletedAt == null,
    );
    return [
      ...topLevel.filter((cat) => cat.popular),
      ...topLevel.filter((cat) => !cat.popular),
    ].slice(0, 8);
  }, [categories]);

  // The two side promos reuse the newest products, so drop them from the grid
  // below instead of showing the same card twice.
  const promoProducts =
    platform === 'web' && products.length >= 6 ? products.slice(0, 2) : [];
  const promoIds = promoProducts.map((product) => product.id);
  // The newest two of each popular category in turn (issue #529), then the
  // plain newest fill what's left, so a thin category never shortens the row.
  const mixedProducts = mixNewProducts<ExtendedProduct>(
    newProductGroups ?? [],
    HOME_NEW_PER_CATEGORY,
    promoIds,
  );
  const gridProducts = mixNewProducts<ExtendedProduct>(
    [[...mixedProducts, ...products]],
    HOME_NEW_PRODUCTS,
    promoIds,
  );

  // --- Endless feed (issue #533) ------------------------------------------
  // Under the last section: "You might also like" across the whole catalog,
  // minus the cards home already shows. After a picked brand's row (mobile
  // only) it moves on to the other brands; a search continues past its last
  // result.
  // Rebuilt each render: the grid changes with the platform (web takes two
  // cards out for its promo tiles), so it must be read after the switch.
  // Joined into a string so the request below only changes with the ids.
  const brandPicked = platform === 'mobile' && selectedBrand != null;
  const shownOnHomeKey = (
    brandPicked
      ? brandProducts.products
      : [
          ...promoProducts,
          ...recommended,
          ...onSale.slice(0, saleCap(platform)),
          ...gridProducts,
        ]
  )
    .map(({ id }) => id)
    .join(',');
  const searchEnded =
    search.isSearching &&
    !search.isLoading &&
    !search.hasMore &&
    !search.failed;
  const brandLoaded =
    !brandPicked || (!brandProducts.isLoading && !brandProducts.failed);
  const topResultCategoryId = search.results[0]?.categoryId as
    | string
    | undefined;
  const feedRequest = useMemo<ProductFeedRequest | null>(() => {
    if (search.isSearching) {
      return searchEnded
        ? {
            anchorCategoryId: topResultCategoryId,
            continues: { searchKeyword: searchTerm },
          }
        : null;
    }
    if (!brandLoaded) return null;
    return {
      // The API takes at most 100; past that a card may show twice.
      excludeIds: shownOnHomeKey
        ? [...new Set(shownOnHomeKey.split(','))].slice(0, 100)
        : undefined,
    };
  }, [
    search.isSearching,
    searchEnded,
    topResultCategoryId,
    searchTerm,
    brandLoaded,
    shownOnHomeKey,
  ]);

  const trustItems = [
    {
      icon: Truck,
      title: t('nationwideDelivery'),
      subtitle: t('nationwideDeliverySub'),
    },
    {
      icon: ShieldCheck,
      title: t('officialWarranty'),
      subtitle: t('officialWarrantySub'),
    },
    { icon: Banknote, title: t('cashOnDelivery'), subtitle: t('payInCash') },
    {
      icon: Headset,
      title: t('chatCustomerSupport'),
      subtitle: `${t('supportHoursDays')}, ${t('supportHoursTime')}`,
    },
  ];

  const endlessFeed = (
    <EndlessFeed
      request={feedRequest}
      endOfResultsText={
        search.isSearching && search.results.length > 0
          ? t('feedEndOfResults')
          : undefined
      }
      restoreScroll
    />
  );

  if (platform === 'web' && search.isSearching) {
    return (
      <Layout showHomeHeader>
        <Box className={web.page}>
          <Box className={web.sectionHead}>
            <Typography
              className={`${fontClassName.className} ${web.sectionTitle}`}
            >
              {searchTitle}
            </Typography>
          </Box>
          <Box className={web.productGrid}>
            {search.results.map((product) => (
              <ProductCard
                product={product}
                key={product.id}
                cartProps={{ cartAction: 'add' }}
              />
            ))}
          </Box>
          {search.isLoading && (
            <ProductGridSkeleton
              count={search.results.length ? 5 : 10}
              // mt-4: the grid's own gap, when this continues the cards above
              className={`${web.productGrid}${search.results.length ? ' mt-4' : ''}`}
            />
          )}
          {search.failed && searchFailure}
          {search.results.length === 0 &&
            !search.isLoading &&
            !search.failed && (
              <Typography
                className={`${fontClassName.className} ${web.emptyText}`}
              >
                {t('noProductsFound')}
              </Typography>
            )}
          <div ref={search.sentinelRef} />
          {endlessFeed}
        </Box>
      </Layout>
    );
  }

  if (platform === 'web') {
    return (
      <Layout showHomeHeader>
        <Box className={web.page}>
          {/* hero banner + side promos (spec 1319-1345) */}
          {(banners.length > 0 || promoProducts.length > 0) && (
            <Box
              className={banners.length > 0 ? web.heroRow : web.heroRowNoBanner}
            >
              {banners.length > 0 && (
                <PromoBannerSection banners={banners} variant="hero" />
              )}
              {promoProducts.length > 0 && (
                <Box
                  className={
                    banners.length > 0 ? web.promoCol : web.promoColWide
                  }
                >
                  {promoProducts.map((product, idx) => (
                    <HomePromoTile
                      key={product.id}
                      product={product}
                      tone={idx === 0 ? 'red' : 'grey'}
                    />
                  ))}
                </Box>
              )}
            </Box>
          )}

          {/* trust strip (spec 1348-1353) — real store promises only */}
          <Box className={web.trustRow}>
            {trustItems.map(({ icon: Icon, title, subtitle }) => (
              <Box key={title} className={web.trustCard}>
                <Box className={web.trustIconBox}>
                  <Icon size={22} />
                </Box>
                <Box>
                  <Typography
                    className={`${fontClassName.className} ${web.trustTitle}`}
                  >
                    {title}
                  </Typography>
                  <Typography
                    className={`${fontClassName.className} ${web.trustSub}`}
                  >
                    {subtitle}
                  </Typography>
                </Box>
              </Box>
            ))}
          </Box>

          {/* shop by category (spec 1356-1366) */}
          {webCategories.length > 0 && (
            <Box className={web.sectionGap}>
              <Box className={web.sectionHead}>
                <Typography
                  className={`${fontClassName.className} ${web.sectionTitle}`}
                >
                  {t('shopByCategory')}
                </Typography>
                <Link href="/category" className={web.viewAll}>
                  {t('viewAll')}
                  <ArrowRight size={16} />
                </Link>
              </Box>
              <Box className={web.categoryGrid}>
                {webCategories.map((category) => (
                  <Box
                    key={category.id}
                    className={web.categoryTile}
                    data-mascot-surface
                    onClick={() => {
                      if (
                        category.successorCategories == null ||
                        category.successorCategories.length === 0
                      ) {
                        setContextProducts([]);
                        router.push(`/product-category/${category.slug}`);
                      } else {
                        router.push(`/category/${category.slug}`);
                      }
                    }}
                  >
                    <CategoryImage
                      initialImgUrl={category.imgUrl}
                      className={web.categoryTileImg}
                    />
                    <Typography
                      className={`${fontClassName.className} ${web.categoryTileName}`}
                    >
                      {parseName(
                        category.name,
                        router.locale ?? DEFAULT_LOCALE,
                      )}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </Box>
          )}

          {staffSections.map(({ list, title, hint, href }) => (
            <Box component="section" className={web.sectionGap} key={href}>
              <Box className={web.sectionHead}>
                <Typography
                  component="h2"
                  className={`${fontClassName.className} ${web.sectionTitle}`}
                >
                  {title}
                </Typography>
                <Link href={href} className={web.viewAll}>
                  {t('viewAll')}
                  <ArrowRight size={16} />
                </Link>
              </Box>
              <Typography
                className={`${fontClassName.className} ${homePageClasses.staffHint}`}
              >
                {hint}
              </Typography>
              <Box className={web.productGrid}>
                {list!.products.map((product) => (
                  <ProductCard
                    product={product}
                    key={product.id}
                    cartProps={{ cartAction: 'add' }}
                  />
                ))}
              </Box>
            </Box>
          ))}

          {/* admin-picked products, in their order — the design's
              "Recommended for you" slot (spec 1383-1390) */}
          {recommended.length > 0 && (
            <Box component="section" className={web.sectionGap}>
              <Box className={web.sectionHead}>
                <Typography
                  component="h2"
                  className={`${fontClassName.className} ${web.sectionTitle}`}
                >
                  {t('recommendedProducts')}
                </Typography>
                <Link href={RECOMMENDED_LISTING_HREF} className={web.viewAll}>
                  {t('viewAll')}
                  <ArrowRight size={16} />
                </Link>
              </Box>
              <Box className={web.productGrid}>
                {recommended.map((product) => (
                  <ProductCard
                    product={product}
                    key={product.id}
                    cartProps={{ cartAction: 'add' }}
                  />
                ))}
              </Box>
            </Box>
          )}

          {onSale.length > 0 && (
            <SaleSection
              products={onSale}
              hasMore={hasMoreSale}
              platform={platform}
            />
          )}

          {secondHandItems.length > 0 && (
            <Box component="section" className={web.sectionGap}>
              <Box className={web.sectionHead}>
                <Typography
                  component="h2"
                  className={`${fontClassName.className} ${web.sectionTitle}`}
                >
                  {t('secondHand')}
                </Typography>
                <Link href="/second-hand" className={web.viewAll}>
                  {t('viewAll')}
                  <ArrowRight size={16} />
                </Link>
              </Box>
              <Typography
                className={`${fontClassName.className} ${homePageClasses.staffHint}`}
              >
                {t('secondHandListNotice')}
              </Typography>
              <Box className={web.productGrid}>
                {secondHandItems.slice(0, 5).map((item) => (
                  <SecondHandCard item={item} key={item.slug} />
                ))}
              </Box>
            </Box>
          )}

          {/* new arrivals grid */}
          <Box component="section">
            <Box className={web.sectionHead}>
              <Typography
                component="h2"
                className={`${fontClassName.className} ${web.sectionTitle}`}
              >
                {t('newProducts')}
              </Typography>
              <Link href={NEWEST_LISTING_HREF} className={web.viewAll}>
                {t('viewAll')}
                <ArrowRight size={16} />
              </Link>
            </Box>
            <Box className={web.productGrid}>
              {gridProducts.map((product) => (
                <ProductCard
                  product={product}
                  key={product.id}
                  cartProps={{ cartAction: 'add' }}
                />
              ))}
            </Box>
            {gridProducts.length === 0 && (
              <Typography
                className={`${fontClassName.className} ${web.emptyText}`}
              >
                {t('noProductsFound')}
              </Typography>
            )}
          </Box>
          <Box className={web.feed}>{endlessFeed}</Box>
        </Box>
      </Layout>
    );
  }

  const mobileProducts = search.isSearching ? search.results : gridProducts;
  const mobileLoading = search.isSearching && search.isLoading;
  // Search pages append below the grid, so only its first page gets the
  // full-height skeleton on top.
  const isAppending = search.isSearching && search.results.length > 0;

  return (
    <Layout showHomeHeader>
      {!search.isSearching && (
        <Box className={homePageClasses.newProductsMobileAppbar[platform]}>
          {(secondHand?.total ?? 0) > 0 && (
            <Box className="w-full px-5 pt-3">
              <ShopSwitch active="new" />
            </Box>
          )}
          <PromoBannerSection banners={banners} />
          <PopularCategoriesSection categories={categories} />
          <AppDownloadBanner />
          <Box className="w-full px-5">
            <HomeBrandChips
              brands={brands}
              selectedId={selectedBrand?.id ?? null}
              onSelect={selectBrand}
            />
          </Box>
        </Box>
      )}
      <Box className="flex flex-row gap-6 w-full">
        <Box className={homePageClasses.main[platform]}>
          {!search.isSearching &&
            staffSections.map(({ list, title, hint, href }) => (
              <Box
                component="section"
                className={homePageClasses.mobileSection}
                key={href}
              >
                <MobileSectionHead title={title ?? ''} href={href} />
                <Typography
                  className={`${fontClassName.className} ${homePageClasses.staffHint}`}
                >
                  {hint}
                </Typography>
                <Box className={homePageClasses.newProductsBox[platform]}>
                  {list!.products.map((product) => (
                    <ProductCard
                      product={product}
                      key={product.id}
                      cartProps={{ cartAction: 'add' }}
                    />
                  ))}
                </Box>
              </Box>
            ))}
          {!search.isSearching && selectedBrand && (
            <Box component="section" className={homePageClasses.mobileSection}>
              <MobileSectionHead
                title={selectedBrand.name}
                href={`/product?brandIds=${encodeURIComponent(selectedBrand.id)}`}
              />
              {brandProducts.isLoading && (
                <ProductGridSkeleton
                  count={4}
                  className={homePageClasses.newProductsBox[platform]}
                />
              )}
              <Box className={homePageClasses.newProductsBox[platform]}>
                {brandProducts.products.map((product) => (
                  <ProductCard
                    product={product}
                    key={product.id}
                    cartProps={{ cartAction: 'add' }}
                  />
                ))}
              </Box>
              {brandProducts.failed && (
                <LoadFailure
                  onRetry={brandProducts.retry}
                  platform={platform}
                />
              )}
              {brandProducts.products.length === 0 &&
                !brandProducts.isLoading &&
                !brandProducts.failed && (
                  <Typography>{t('noProductsFound')}</Typography>
                )}
            </Box>
          )}
          {!search.isSearching && !selectedBrand && recommended.length > 0 && (
            <Box component="section" className={homePageClasses.mobileSection}>
              <MobileSectionHead
                title={t('recommendedProducts')}
                href={RECOMMENDED_LISTING_HREF}
              />
              <Box className={homePageClasses.newProductsBox[platform]}>
                {recommended.map((product) => (
                  <ProductCard
                    product={product}
                    key={product.id}
                    cartProps={{ cartAction: 'add' }}
                  />
                ))}
              </Box>
            </Box>
          )}
          {!search.isSearching && !selectedBrand && onSale.length > 0 && (
            <SaleSection
              products={onSale}
              hasMore={hasMoreSale}
              platform={platform}
            />
          )}
          {/* A picked brand is the whole feed: New products would bury it. */}
          {(search.isSearching || !selectedBrand) && (
            <Box component="section" className="w-full">
              <MobileSectionHead
                title={search.isSearching ? searchTitle : t('newProducts')}
                href={search.isSearching ? undefined : NEWEST_LISTING_HREF}
              />

              {mobileLoading && !isAppending && (
                <ProductGridSkeleton
                  count={8}
                  className={homePageClasses.newProductsBox[platform]}
                />
              )}
              <Box className={homePageClasses.newProductsBox[platform]}>
                {mobileProducts.length > 0 &&
                  mobileProducts.map((product, idx) => (
                    <ProductCard
                      product={product}
                      key={search.isSearching ? product.id : idx}
                      cartProps={{ cartAction: 'add' }}
                    />
                  ))}
              </Box>
              {mobileLoading && isAppending && (
                <ProductGridSkeleton
                  count={2}
                  // mt-3: the grid's own gap, continuing the cards above
                  className={`${homePageClasses.newProductsBox[platform]} mt-3`}
                />
              )}
              {search.failed && searchFailure}
              {mobileProducts.length === 0 &&
                !mobileLoading &&
                !search.failed && (
                  <Typography>{t('noProductsFound')}</Typography>
                )}
              {search.isSearching && <div ref={search.sentinelRef} />}
            </Box>
          )}
          {endlessFeed}
        </Box>
      </Box>
    </Layout>
  );
}
