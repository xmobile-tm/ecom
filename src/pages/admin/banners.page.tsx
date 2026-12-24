import AddEditBannerDialog from '@/pages/components/AddEditBannerDialog';
import DeleteDialog from '@/pages/components/DeleteDialog';
import { canViewAdminPanel, isStaffGrade } from '@/lib/roles';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { isHelperRefusal } from '@/pages/lib/helperRefusal';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import { deleteBanner, fetchAllBanners } from '@/pages/lib/apis';
import {
  getBannerMediaUrl,
  PRODUCT_IMAGE_FALLBACK,
} from '@/pages/lib/mediaUrls';
import { PromoBannerData } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  IconButton,
  Snackbar,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useState } from 'react';

type SnackbarSeverity = 'error' | 'warning' | 'success';

export const getServerSideProps = adminServerSideProps();

/** Chip for a banner; the schedule rule matches `getActiveBanners`. */
function bannerStatus({ isActive, startsAt, endsAt }: PromoBannerData) {
  if (!isActive)
    return { labelKey: 'bannerInactive', color: 'default' } as const;
  const now = Date.now();
  if (startsAt && new Date(startsAt).getTime() > now)
    return { labelKey: 'bannerScheduled', color: 'info' } as const;
  if (endsAt && new Date(endsAt).getTime() < now)
    return { labelKey: 'bannerExpired', color: 'warning' } as const;
  return { labelKey: 'bannerActive', color: 'success' } as const;
}

export default function BannersAdminPage() {
  const router = useRouter();
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const t = useTranslations();
  const { user, accessToken, isLoading: isUserLoading } = useUserContext();

  const [banners, setBanners] = useState<PromoBannerData[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<PromoBannerData | undefined>();
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [snackbarOpen, setSnackbarOpen] = useState(false);
  const [snackbarSeverity, setSnackbarSeverity] =
    useState<SnackbarSeverity>('success');
  const [snackbarMessage, setSnackbarMessage] = useState('');

  const showSnackbar = (message: string, severity: SnackbarSeverity) => {
    setSnackbarMessage(message);
    setSnackbarSeverity(severity);
    setSnackbarOpen(true);
  };

  const isAuthorized = user && canViewAdminPanel(user.grade);
  // A Helper only looks.
  const canEdit = isStaffGrade(user?.grade);

  const loadBanners = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAllBanners(accessToken);
      setBanners(data);
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    if (isAuthorized) loadBanners();
  }, [isAuthorized, loadBanners]);

  if (!isUserLoading && !isAuthorized) {
    router.push('/');
  }
  if (isUserLoading || !isAuthorized) {
    return null;
  }

  const handleDialogSuccess = (
    message: string,
    severity: SnackbarSeverity = 'success',
  ) => {
    showSnackbar(message, severity);
    if (severity === 'success') loadBanners();
  };

  const handleDelete = async () => {
    if (!deletingId) return;
    try {
      await deleteBanner(deletingId, accessToken);
      showSnackbar(t('bannerDeleted'), 'success');
      await loadBanners();
    } catch (error) {
      // The admin layout already says why.
      if (!isHelperRefusal(error)) {
        showSnackbar((error as Error).message, 'error');
      }
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <AdminLayout titleKey="promoBanners">
      <Box sx={{}} className="flex flex-col gap-6 w-full">
        {canEdit && (
          <>
            <Box className="flex flex-row items-center justify-end gap-2">
              <Button
                variant="contained"
                startIcon={<AddIcon />}
                sx={{ textTransform: 'none' }}
                onClick={() => {
                  setEditing(undefined);
                  setDialogOpen(true);
                }}
              >
                {t('addBanner')}
              </Button>
            </Box>

            <Divider />
          </>
        )}

        {loading && (
          <Box className="flex justify-center py-10">
            <CircularProgress />
          </Box>
        )}

        {!loading && banners.length === 0 && (
          <Typography color="text.secondary">{t('noBanners')}</Typography>
        )}

        {!loading && banners.length > 0 && (
          <Box className="flex flex-col gap-3">
            {banners.map((banner) => (
              <Box
                key={banner.id}
                className="flex flex-row items-center gap-4 border border-[#eee] rounded-[10px] p-3"
              >
                <img
                  alt="banner"
                  src={
                    getBannerMediaUrl(banner.imgUrls.default) ??
                    PRODUCT_IMAGE_FALLBACK
                  }
                  width={isMdUp ? 160 : 96}
                  style={{
                    aspectRatio: '2 / 1',
                    objectFit: 'cover',
                    borderRadius: 8,
                    flexShrink: 0,
                  }}
                  onError={(error) => {
                    error.currentTarget.onerror = null;
                    error.currentTarget.src = PRODUCT_IMAGE_FALLBACK;
                  }}
                />
                <Box className="flex flex-col gap-1 flex-1 min-w-0">
                  <Box className="flex flex-row items-center gap-2 flex-wrap">
                    <Chip
                      size="small"
                      label={t(bannerStatus(banner).labelKey)}
                      color={bannerStatus(banner).color}
                    />
                    <Typography fontSize={13} color="text.secondary">
                      {t('bannerSortOrder')}: {banner.sortOrder}
                    </Typography>
                  </Box>
                  {banner.redirectUrl ? (
                    <Typography fontSize={13} className="truncate">
                      {t('bannerRedirect')}: {banner.redirectUrl}
                    </Typography>
                  ) : (
                    <Typography fontSize={13} color="text.secondary">
                      {t('bannerRedirectNone')}
                    </Typography>
                  )}
                  {(banner.startsAt || banner.endsAt) && (
                    <Typography fontSize={12} color="text.secondary">
                      {banner.startsAt
                        ? new Date(banner.startsAt).toLocaleString()
                        : '…'}{' '}
                      —{' '}
                      {banner.endsAt
                        ? new Date(banner.endsAt).toLocaleString()
                        : '…'}
                    </Typography>
                  )}
                </Box>
                {canEdit && (
                  <Box className="flex flex-row gap-1">
                    <IconButton
                      onClick={() => {
                        setEditing(banner);
                        setDialogOpen(true);
                      }}
                    >
                      <EditOutlinedIcon color="primary" />
                    </IconButton>
                    <IconButton onClick={() => setDeletingId(banner.id)}>
                      <DeleteOutlinedIcon color="error" />
                    </IconButton>
                  </Box>
                )}
              </Box>
            ))}
          </Box>
        )}
      </Box>

      {canEdit && dialogOpen && (
        <AddEditBannerDialog
          banner={editing}
          existingBanners={banners}
          handleClose={() => setDialogOpen(false)}
          onSuccess={handleDialogSuccess}
        />
      )}

      {canEdit && deletingId != null && (
        <DeleteDialog
          title={t('deleteBannerTitle')}
          description={t('deleteBannerDescription')}
          handleClose={() => setDeletingId(null)}
          handleDelete={handleDelete}
        />
      )}

      <Snackbar
        open={snackbarOpen}
        autoHideDuration={4000}
        onClose={() => setSnackbarOpen(false)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert
          onClose={() => setSnackbarOpen(false)}
          severity={snackbarSeverity}
          sx={{ width: '100%' }}
        >
          {snackbarMessage}
        </Alert>
      </Snackbar>
    </AdminLayout>
  );
}
