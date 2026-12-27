import { hairline } from '@/styles/theme';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import StorageIcon from '@mui/icons-material/Storage';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import WifiOffIcon from '@mui/icons-material/WifiOff';
import { Box, Button, Chip, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

export interface SheetNoticeProps {
  online: boolean;
  needsSignIn: boolean;
  storageFailed: boolean;
  attentionCount: number;
  onOpenAttention: () => void;
}

export default function SheetNotice({
  online,
  needsSignIn,
  storageFailed,
  attentionCount,
  onOpenAttention,
}: SheetNoticeProps) {
  const t = useTranslations();

  if (online && !needsSignIn && !storageFailed && attentionCount === 0) {
    return null;
  }

  return (
    <Box
      role="status"
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 1.5,
        px: 1.5,
        py: 0.75,
        bgcolor: needsSignIn || storageFailed ? '#FFF4E5' : '#F4F6FA',
        borderBottom: `1px solid ${hairline}`,
      }}
    >
      {!online && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <WifiOffIcon sx={{ fontSize: 16, color: 'warning.dark' }} />
          <Typography variant="body2" fontWeight={500}>
            {t('priceSheetOffline')}
          </Typography>
        </Box>
      )}

      {needsSignIn && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ErrorOutlineIcon sx={{ fontSize: 16, color: 'error.main' }} />
          <Typography variant="body2" fontWeight={500} color="error.dark">
            {t('priceSheetSignIn')}
          </Typography>
          <Button
            component={Link}
            href="/user/signin"
            size="small"
            variant="outlined"
            color="error"
            sx={{ textTransform: 'none', py: 0.25, minHeight: 26 }}
          >
            {t('signin')}
          </Button>
        </Box>
      )}

      {storageFailed && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <StorageIcon sx={{ fontSize: 16, color: 'warning.dark' }} />
          <Typography variant="body2" fontWeight={500} color="warning.dark">
            {t('priceSheetStorageFailed')}
          </Typography>
        </Box>
      )}

      {attentionCount > 0 && (
        <Chip
          icon={<WarningAmberIcon />}
          label={`${t('priceSheetOnlyAttention')} (${attentionCount})`}
          color="warning"
          size="small"
          onClick={onOpenAttention}
          sx={{ fontWeight: 600 }}
        />
      )}
    </Box>
  );
}
