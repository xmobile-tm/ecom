import type { AdminOverview } from '@/lib/adminOverviewTypes';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { fontClassName, hairline } from '@/styles/theme';
import { Alert, Box, Button, Skeleton, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';
import OverviewBlocks from './overview/OverviewBlocks';

export const getServerSideProps = adminServerSideProps();

// Analytics comes last and lazily: the blocks above must not wait for it.
const AnalyticsDashboard = dynamic(
  () => import('./analytics/AnalyticsDashboard'),
  { ssr: false, loading: () => <Skeleton variant="rounded" height={240} /> },
);

const QUICK_ACTIONS = [
  { labelKey: 'adminOverviewAddProduct', href: '/admin/products' },
  { labelKey: 'adminNavBulkEdit', href: '/admin/bulk-edit' },
  { labelKey: 'addBanner', href: '/admin/banners' },
  { labelKey: 'updatePrices', href: '/admin/prices/update' },
];

export default function AdminOverviewPage() {
  const t = useTranslations();
  const { locale } = useRouter();
  const { accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const [data, setData] = useState<AdminOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  const hasToken = Boolean(accessToken);

  useEffect(() => {
    if (!hasToken) return;
    let cancelled = false;
    setFailed(false);
    fetchWithCreds<AdminOverview>({
      accessToken: tokenRef.current ?? '',
      path: '/api/admin/overview',
      method: 'GET',
    })
      .then((res) => {
        if (cancelled) return;
        if (res.success && res.data) setData(res.data);
        else setFailed(true);
      })
      .catch(() => !cancelled && setFailed(true));
    // eslint-disable-next-line consistent-return
    return () => {
      cancelled = true;
    };
  }, [hasToken, attempt, fetchWithCreds]);

  return (
    <AdminLayout titleKey="adminNavOverview">
      <Box className="flex flex-col gap-4 w-full">
        {failed && (
          <Alert
            severity="error"
            action={
              <Button
                color="inherit"
                size="small"
                onClick={() => setAttempt((n) => n + 1)}
              >
                {t('analyticsRetry')}
              </Button>
            }
          >
            {t('adminOverviewLoadError')}
          </Alert>
        )}
        {!data && !failed && (
          <Skeleton
            variant="rounded"
            height={200}
            data-testid="overview-wait"
          />
        )}
        {data && (
          <OverviewBlocks data={data} now={Date.now()} locale={locale} />
        )}

        <Box>
          <Typography
            className={fontClassName.className}
            fontWeight={600}
            sx={{ mb: 1 }}
          >
            {t('adminOverviewQuickActions')}
          </Typography>
          <Box className="flex flex-wrap gap-2">
            {QUICK_ACTIONS.map((action) => (
              <Button
                key={action.href}
                component={Link}
                href={action.href}
                variant="outlined"
                className={fontClassName.className}
                sx={{ textTransform: 'none', borderColor: hairline }}
              >
                {t(action.labelKey)}
              </Button>
            ))}
          </Box>
        </Box>

        {data && <AnalyticsDashboard />}
      </Box>
    </AdminLayout>
  );
}
