import { canViewAdminPanel } from '@/lib/roles';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { useUserContext } from '@/pages/lib/UserContext';
import { Box } from '@mui/material';
import { useRouter } from 'next/router';
import { useEffect } from 'react';

import AnalyticsDashboard from './AnalyticsDashboard';
import { adminAnalyticsServerProps } from './serverProps';

export const getServerSideProps = adminAnalyticsServerProps;

export default function AdminAnalyticsPage() {
  const router = useRouter();
  const { user, isLoading: isUserLoading } = useUserContext();
  const isAuthorized = canViewAdminPanel(user?.grade);

  useEffect(() => {
    if (!isUserLoading && !isAuthorized) router.push('/');
  }, [isUserLoading, isAuthorized, router]);

  if (isUserLoading || !isAuthorized) return null;

  return (
    <AdminLayout titleKey="analytics">
      <Box className="flex flex-col gap-4 w-full">
        <AnalyticsDashboard />
      </Box>
    </AdminLayout>
  );
}
