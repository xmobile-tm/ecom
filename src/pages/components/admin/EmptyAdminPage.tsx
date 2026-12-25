import { hairline, muted } from '@/styles/theme';
import { Box, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import AdminLayout from './AdminLayout';

/** Placeholder body for admin pages that haven't been built yet. */
export default function EmptyAdminPage({ titleKey }: { titleKey: string }) {
  const t = useTranslations();
  return (
    <AdminLayout titleKey={titleKey}>
      <Box
        sx={{
          py: 10,
          textAlign: 'center',
          backgroundColor: '#fff',
          border: `1px dashed ${hairline}`,
          borderRadius: 3,
        }}
      >
        <Typography sx={{ color: muted }}>{t('adminComingSoon')}</Typography>
      </Box>
    </AdminLayout>
  );
}
