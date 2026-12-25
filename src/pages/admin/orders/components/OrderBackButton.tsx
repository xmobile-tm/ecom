import { fontClassName } from '@/styles/theme';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { Button } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';

export default function OrderBackButton() {
  const t = useTranslations();
  const router = useRouter();

  return (
    <Button
      startIcon={<ArrowBackIcon />}
      onClick={() => router.push('/admin/orders')}
      className={fontClassName.className}
      sx={{ textTransform: 'none', mb: 1, alignSelf: 'flex-start' }}
    >
      {t('back')}
    </Button>
  );
}
