import { canViewAdminPanel } from '@/lib/roles';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import { SnackbarProps } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import {
  buildPriceListBlob,
  priceListFileName,
} from '@/pages/admin/prices/priceList/lib';
import {
  PriceSelectionFields,
  usePriceSelection,
} from '@/pages/admin/prices/priceList/PriceSelection';
import { usePriceListData } from '@/pages/admin/prices/priceList/usePriceListData';
import DownloadIcon from '@mui/icons-material/Download';
import {
  Alert,
  Box,
  Button,
  Snackbar,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useState } from 'react';

export const getServerSideProps = adminServerSideProps();

export default function PriceList() {
  const router = useRouter();
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const t = useTranslations();
  const { user } = useUserContext();
  const [loading, setLoading] = useState(false);
  const [snackbarOpen, setSnackbarOpen] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState<SnackbarProps>();

  // Downloading changes nothing, so a Helper gets the whole screen too.
  const canView = canViewAdminPanel(user?.grade);

  const showSnackbar = (message: string, severity: 'success' | 'error') => {
    setSnackbarOpen(true);
    setSnackbarMessage({ message, severity });
  };

  const { allPrices, rates, brands, brandPriceIds } = usePriceListData(
    (messageKey) => showSnackbar(messageKey, 'error'),
  );
  const selection = usePriceSelection({ allPrices, brands, brandPriceIds });

  const handleDownload = async () => {
    setLoading(true);
    try {
      const blob = await buildPriceListBlob(
        selection.sections,
        rates,
        t('prices').toLocaleUpperCase(router.locale),
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = priceListFileName(selection.fileName);
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error(error);
      showSnackbar('downloadPricesError', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AdminLayout titleKey="adminNavPriceList">
      {canView && (
        <Box
          sx={{
            px: isMdUp ? 4 : 1,
          }}
          className="flex flex-col gap-4 w-full h-full pb-8"
        >
          <Typography
            fontWeight={600}
            fontSize={isMdUp ? 20 : 18}
            sx={{ display: isMdUp ? undefined : 'none' }}
          >
            {t('downloadPriceList')}
          </Typography>
          <Typography fontSize={isMdUp ? 16 : 14}>
            {t(
              selection.mode === 'brand'
                ? 'priceListDescriptionBrands'
                : 'priceListDescription',
            )}
          </Typography>

          <PriceSelectionFields selection={selection} />

          <Box className="flex flex-row gap-2">
            <Button
              variant="contained"
              disabled={
                loading || selection.priceCount === 0 || rates.length === 0
              }
              startIcon={<DownloadIcon />}
              sx={{
                textTransform: 'none',
                fontSize: isMdUp ? 18 : 16,
                height: isMdUp ? 52 : 42,
              }}
              onClick={handleDownload}
            >
              <Typography>{t('downloadPrices')}</Typography>
            </Button>
          </Box>

          <Snackbar
            open={snackbarOpen}
            autoHideDuration={6000}
            onClose={(_, reason) => {
              if (reason === 'clickaway') {
                return;
              }
              setSnackbarOpen(false);
            }}
          >
            <Alert
              onClose={() => setSnackbarOpen(false)}
              severity={snackbarMessage?.severity}
              variant="filled"
              sx={{ width: '100%' }}
            >
              {snackbarMessage?.message && t(snackbarMessage.message)}
            </Alert>
          </Snackbar>
        </Box>
      )}
    </AdminLayout>
  );
}
