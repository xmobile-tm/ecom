import type { HiddenProductGroup } from '@/lib/adminOverviewTypes';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { Alert, Box, Button, Skeleton } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';
import HiddenProductGroups from './HiddenProductGroups';

export const getServerSideProps = adminServerSideProps();

export default function HiddenProductsPage() {
  const t = useTranslations();
  const { locale } = useRouter();
  const { accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const [groups, setGroups] = useState<HiddenProductGroup[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  const hasToken = Boolean(accessToken);

  useEffect(() => {
    if (!hasToken) return;
    let cancelled = false;
    setFailed(false);
    fetchWithCreds<HiddenProductGroup[]>({
      accessToken: tokenRef.current ?? '',
      path: '/api/admin/hidden-products',
      method: 'GET',
    })
      .then((res) => {
        if (cancelled) return;
        if (res.success && res.data) setGroups(res.data);
        else setFailed(true);
      })
      .catch(() => !cancelled && setFailed(true));
    // eslint-disable-next-line consistent-return
    return () => {
      cancelled = true;
    };
  }, [hasToken, attempt, fetchWithCreds]);

  return (
    <AdminLayout titleKey="adminNavHiddenProducts">
      <Box className="flex flex-col gap-4 w-full">
        {failed && (
          <Alert
            severity="error"
            action={
              <Button color="inherit" onClick={() => setAttempt((n) => n + 1)}>
                {t('analyticsRetry')}
              </Button>
            }
          >
            {t('adminOverviewLoadError')}
          </Alert>
        )}
        {!groups && !failed && (
          <Skeleton
            variant="rounded"
            height={320}
            data-testid="hidden-loading"
          />
        )}
        {groups && (
          <HiddenProductGroups groups={groups} locale={locale ?? 'ru'} />
        )}
      </Box>
    </AdminLayout>
  );
}
