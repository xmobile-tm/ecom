import { isStaffGrade } from '@/lib/roles';
import AdminChatPanel from '@/pages/components/admin/AdminChatPanel';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import { hasInAppHistory } from '@/pages/lib/inAppHistory';
import { useUserContext } from '@/pages/lib/UserContext';
import { useVisualViewport } from '@/pages/lib/useVisualViewport';
import { fontClassName, navy } from '@/styles/theme';
import {
  Box,
  CircularProgress,
  Paper,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useState } from 'react';

export const getServerSideProps = adminServerSideProps();

export default function Page() {
  const t = useTranslations();
  const router = useRouter();
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const [mounted, setMounted] = useState(false);
  const { user, isLoading } = useUserContext();
  const visualViewport = useVisualViewport();

  useEffect(() => {
    setMounted(true);
  }, []);

  // AdminLayout handles the non-staff redirect on desktop; repeat it on phones
  useEffect(() => {
    if (!mounted || isMdUp) return;
    if (!isLoading && !isStaffGrade(user?.grade)) {
      router.replace('/');
    }
  }, [mounted, isMdUp, isLoading, user?.grade, router]);

  const handleExit = useCallback(() => {
    if (hasInAppHistory()) {
      router.back();
    } else {
      router.push('/');
    }
  }, [router]);

  if (!mounted) {
    return (
      <Box
        sx={{
          position: 'fixed',
          inset: 0,
          backgroundColor: '#fff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <CircularProgress sx={{ color: navy }} />
      </Box>
    );
  }

  if (isMdUp) {
    return (
      <AdminLayout titleKey="adminNavChat">
        <AdminChatPanel />
      </AdminLayout>
    );
  }

  return (
    <>
      <Head>
        <title>{`${t('adminNavChat')} · ${t('adminPanel')}`}</title>
      </Head>
      <Paper
        className={fontClassName.className}
        sx={{
          position: 'fixed',
          top: visualViewport ? visualViewport.offsetTop : 0,
          left: 0,
          right: 0,
          width: '100%',
          height: visualViewport ? visualViewport.height : '100%',
          zIndex: 1300,
          borderRadius: 0,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          '& .MuiTypography-root': { fontFamily: 'inherit' },
        }}
      >
        <AdminChatPanel fullScreen onExit={handleExit} />
      </Paper>
    </>
  );
}
