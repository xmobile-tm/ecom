import type { AdminOverview } from '@/lib/adminOverviewTypes';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { isSuperuserGrade } from '@/lib/roles';
import { Alert, Box, Button, Skeleton } from '@mui/material';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';
import ApprovalsBox from './overview/ApprovalsBox';
import OverviewBlocks from './overview/OverviewBlocks';
import RecentActivity from './overview/RecentActivity';
import useEditProductDialog from './products/useEditProductDialog';

export const getServerSideProps = adminServerSideProps();

// Analytics comes last and lazily: the blocks above must not wait for it.
const AnalyticsDashboard = dynamic(
  () => import('./analytics/AnalyticsDashboard'),
  { ssr: false, loading: () => <Skeleton variant="rounded" height={240} /> },
);

export default function AdminOverviewPage() {
  const t = useTranslations();
  const { locale } = useRouter();
  const { accessToken, user } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const [data, setData] = useState<AdminOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  const hasToken = Boolean(accessToken);
  // An edited product may no longer belong in the hidden-products block.
  const { openEditDialog, editDialog } = useEditProductDialog(() =>
    setAttempt((n) => n + 1),
  );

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
        <ApprovalsBox />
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
          <OverviewBlocks
            data={data}
            now={Date.now()}
            locale={locale}
            onEditProduct={openEditDialog}
          />
        )}
        {editDialog}

        {data && <AnalyticsDashboard overview />}

        {isSuperuserGrade(user?.grade) && <RecentActivity />}
      </Box>
    </AdminLayout>
  );
}
