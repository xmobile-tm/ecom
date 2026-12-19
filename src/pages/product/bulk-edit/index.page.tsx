import { verifyToken } from '@/pages/api/utils/authMiddleware';
import { isStaff, isSuperuser } from '@/pages/api/utils/staffAuth';
import { REFRESH_SECRET } from '@/pages/api/utils/tokenUtils';
import Layout from '@/pages/components/Layout';
import {
  appBarHeight,
  AUTH_REFRESH_COOKIE_NAME,
  mobileAppBarHeight,
} from '@/pages/lib/constants';
import PricesBulkTab from '@/pages/product/bulk-edit/PricesBulkTab';
import ProductsBulkTab from '@/pages/product/bulk-edit/ProductsBulkTab';
import {
  Box,
  Tab,
  Tabs,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { GetServerSideProps } from 'next';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useState } from 'react';

type BulkTab = 'products' | 'prices';

// Inline rather than the page's flex utility classes, so `display: none`
// cannot lose to a class that sets display too.
const tabPanelSx = (visible: boolean) => ({
  display: visible ? 'flex' : 'none',
  flexDirection: 'column',
  gap: 2,
});

interface BulkEditProps {
  canEditProducts: boolean;
  initialTab: BulkTab;
}

// Staff only. The Prices tab is open to every admin; the Products tab, which
// rewrites the whole catalog, stays SUPERUSER-only — the same split as the
// endpoints behind them (/api/prices/bulk vs /api/product/bulk). Anyone else is
// redirected home before the page is built.
export const getServerSideProps: GetServerSideProps<BulkEditProps> = async (
  context,
) => {
  const home = {
    redirect: { destination: `/${context.locale || 'ru'}/`, permanent: false },
  };
  const refreshToken = context.req.cookies[AUTH_REFRESH_COOKIE_NAME];
  if (!refreshToken) return home;
  let canEditProducts: boolean;
  try {
    const decoded = await verifyToken(refreshToken, REFRESH_SECRET);
    if (!isStaff(decoded.grade)) return home;
    canEditProducts = isSuperuser(decoded.grade);
  } catch {
    return home;
  }

  return {
    props: {
      canEditProducts,
      initialTab:
        canEditProducts && context.query.tab !== 'prices'
          ? 'products'
          : 'prices',
      messages: (await import(`../../../i18n/${context.locale}.json`)).default,
    },
  };
};

export default function BulkEdit({
  canEditProducts,
  initialTab,
}: BulkEditProps) {
  const router = useRouter();
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const t = useTranslations();
  const [tab, setTab] = useState<BulkTab>(initialTab);
  // A tab is mounted the first time it is opened and then kept, so switching
  // away does not throw out a preview — and the Prices tab's price download
  // is not paid for by a superuser who only came for products.
  const [opened, setOpened] = useState<Set<BulkTab>>(new Set([initialTab]));

  const title = canEditProducts ? t('bulkUpload') : t('bulkUploadPrices');

  const switchTab = (next: BulkTab) => {
    setTab(next);
    setOpened((previous) => new Set(previous).add(next));
    // In the address so a refresh or a shared link lands on the same tab.
    router.replace(
      {
        pathname: router.pathname,
        query: next === 'prices' ? { tab: next } : {},
      },
      undefined,
      { shallow: true },
    );
  };

  return (
    <Layout
      mobileBackButton
      mobilePageTitle={title}
      handleHeaderBackButton={() => router.push('/')}
    >
      <Box
        sx={{
          mt: isMdUp
            ? `${appBarHeight * 1.25}px`
            : `${mobileAppBarHeight * 1.25}px`,
          px: isMdUp ? 4 : 1,
        }}
        className="flex flex-col gap-4 w-full h-full pb-8"
      >
        <Typography
          fontWeight={600}
          fontSize={isMdUp ? 20 : 18}
          sx={{ display: isMdUp ? undefined : 'none' }}
        >
          {title}
        </Typography>
        {canEditProducts && (
          <Tabs
            value={tab}
            onChange={(_, next: BulkTab) => switchTab(next)}
            sx={{ borderBottom: 1, borderColor: 'divider' }}
          >
            <Tab
              value="products"
              label={t('products')}
              sx={{ textTransform: 'none' }}
            />
            <Tab
              value="prices"
              label={t('prices')}
              sx={{ textTransform: 'none' }}
            />
          </Tabs>
        )}
        {canEditProducts && opened.has('products') && (
          <Box sx={tabPanelSx(tab === 'products')}>
            <ProductsBulkTab />
          </Box>
        )}
        {opened.has('prices') && (
          <Box sx={tabPanelSx(tab === 'prices')}>
            <PricesBulkTab />
          </Box>
        )}
      </Box>
    </Layout>
  );
}
