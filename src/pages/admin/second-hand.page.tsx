import { isStaffGrade } from '@/lib/roles';
import { PAGE_SIZE } from '@/lib/secondHand/fields';
import type { SecondHandAdminItem } from '@/lib/secondHand/types';
import DeleteDialog from '@/pages/components/DeleteDialog';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import ListingForm from '@/pages/components/secondHand/admin/ListingForm';
import ListingRow from '@/pages/components/secondHand/admin/ListingRow';
import {
  deleteSecondHandListing,
  fetchAdminSecondHandListings,
  resolveSecondHandErrorKey,
  updateSecondHandStatus,
  type AdminStatusFilter,
  type StatusAction,
} from '@/pages/components/secondHand/admin/api';
import { fetchBrands } from '@/pages/lib/apis';
import type { BrandProps } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { fontClassName, muted, navy } from '@/styles/theme';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Pagination,
  Snackbar,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useRef, useState } from 'react';

type SnackbarSeverity = 'success' | 'error';

const STATUS_FILTERS: readonly AdminStatusFilter[] = [
  'ALL',
  'ACTIVE',
  'EXPIRED',
  'SOLD',
];

export const getServerSideProps = adminServerSideProps(false, {
  staffOnly: true,
});

export default function SecondHandAdminPage() {
  const router = useRouter();
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const t = useTranslations();
  const {
    user,
    accessToken,
    setAccessToken,
    isLoading: isUserLoading,
  } = useUserContext();

  const isStaff = isStaffGrade(user?.grade);

  const [statusFilter, setStatusFilter] = useState<AdminStatusFilter>('ALL');
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);
  const [items, setItems] = useState<SecondHandAdminItem[]>([]);
  const [total, setTotal] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [loading, setLoading] = useState(true);
  const [brands, setBrands] = useState<BrandProps[]>([]);
  const listRequestIdRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SecondHandAdminItem | undefined>();
  const [deleting, setDeleting] = useState<SecondHandAdminItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [snackbarOpen, setSnackbarOpen] = useState(false);
  const [snackbarSeverity, setSnackbarSeverity] =
    useState<SnackbarSeverity>('success');
  const [snackbarMessage, setSnackbarMessage] = useState('');

  const showSnackbar = useCallback(
    (message: string, severity: SnackbarSeverity) => {
      setSnackbarMessage(message);
      setSnackbarSeverity(severity);
      setSnackbarOpen(true);
    },
    [],
  );

  useEffect(() => {
    if (!isUserLoading && !isStaff) {
      router.replace('/');
    }
  }, [isUserLoading, isStaff, router]);

  useEffect(() => {
    if (!isStaff) return;
    fetchBrands()
      .then((list) => setBrands(list))
      .catch(() => setBrands([]));
  }, [isStaff]);

  const triggerReload = useCallback(() => {
    setReloadTick((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (!isStaff || !accessToken) return undefined;

    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    listRequestIdRef.current += 1;
    const requestId = listRequestIdRef.current;

    setLoading(true);
    (async () => {
      try {
        const res = await fetchAdminSecondHandListings({
          status: statusFilter,
          page,
          accessToken,
          setAccessToken,
          signal: controller.signal,
        });
        if (listRequestIdRef.current !== requestId) return;
        if (res.success && res.data) {
          const nextPageCount = Math.max(1, res.data.pageCount);
          setItems(res.data.items);
          setTotal(res.data.total);
          setPageCount(nextPageCount);
          if (page > nextPageCount) {
            setPage(nextPageCount);
          }
        } else {
          showSnackbar(t('secondHandLoadError'), 'error');
        }
      } catch {
        if (
          listRequestIdRef.current !== requestId ||
          controller.signal.aborted
        ) {
          return;
        }
        showSnackbar(t('secondHandLoadError'), 'error');
      } finally {
        if (listRequestIdRef.current === requestId) {
          setLoading(false);
        }
      }
    })();

    return () => {
      controller.abort();
      if (listRequestIdRef.current === requestId) {
        listRequestIdRef.current += 1;
      }
    };
  }, [
    isStaff,
    accessToken,
    setAccessToken,
    statusFilter,
    page,
    reloadTick,
    showSnackbar,
    t,
  ]);

  if (isUserLoading || !isStaff) {
    return null;
  }

  const handleStatusChange = async (
    item: SecondHandAdminItem,
    action: StatusAction,
  ) => {
    setBusyId(item.id);
    try {
      const res = await updateSecondHandStatus({
        id: item.id,
        action,
        accessToken,
        setAccessToken,
      });
      if (res.success) {
        showSnackbar(t('secondHandSaved'), 'success');
        triggerReload();
      } else {
        showSnackbar(t(resolveSecondHandErrorKey(res.message)), 'error');
      }
    } catch {
      showSnackbar(t('secondHandSaveError'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setBusyId(deleting.id);
    try {
      const res = await deleteSecondHandListing({
        id: deleting.id,
        accessToken,
        setAccessToken,
      });
      if (res.success) {
        showSnackbar(t('deleteItemSuccess'), 'success');
        setDeleting(null);
        triggerReload();
      } else {
        showSnackbar(t('secondHandSaveError'), 'error');
      }
    } catch {
      showSnackbar(t('secondHandSaveError'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AdminLayout titleKey="adminNavSecondHand">
      <Box className="flex flex-col gap-4 w-full">
        <Box className="flex flex-row items-center justify-between gap-3 flex-wrap">
          <Box className="flex flex-row items-center gap-2 flex-wrap">
            {STATUS_FILTERS.map((filter) => {
              const selected = statusFilter === filter;
              return (
                <Chip
                  key={filter}
                  clickable
                  label={t(`secondHandStatus${filter}`)}
                  onClick={() => {
                    setStatusFilter(filter);
                    setPage(1);
                  }}
                  className={fontClassName.className}
                  sx={{
                    minHeight: 44,
                    px: 1,
                    fontSize: 14,
                    fontWeight: 600,
                    borderRadius: '10px',
                    bgcolor: selected ? navy : '#fff',
                    color: selected ? '#fff' : undefined,
                    '&:hover': {
                      bgcolor: selected ? '#1A1258' : '#F5F5F8',
                    },
                  }}
                />
              );
            })}
          </Box>

          <Button
            variant="contained"
            startIcon={<Plus size={18} />}
            className={fontClassName.className}
            sx={{
              textTransform: 'none',
              minHeight: 44,
              borderRadius: '10px',
              bgcolor: navy,
              fontWeight: 600,
              '&:hover': { bgcolor: '#1A1258' },
            }}
            onClick={() => {
              setEditing(undefined);
              setFormOpen(true);
            }}
          >
            {t('secondHandAdd')}
          </Button>
        </Box>

        {loading && (
          <Box className="flex justify-center py-10">
            <CircularProgress />
          </Box>
        )}

        {!loading && items.length === 0 && (
          <Typography
            className={fontClassName.className}
            sx={{ color: muted, py: 4, textAlign: 'center' }}
          >
            {t('secondHandEmpty')}
          </Typography>
        )}

        {!loading && items.length > 0 && (
          <Box className="flex flex-col gap-3">
            {items.map((item) => (
              <ListingRow
                key={item.id}
                item={item}
                isDesktop={isMdUp}
                busy={busyId === item.id}
                onEdit={(target) => {
                  setEditing(target);
                  setFormOpen(true);
                }}
                onStatusAction={handleStatusChange}
                onDelete={(target) => setDeleting(target)}
              />
            ))}
          </Box>
        )}

        {total > 0 && (
          <Box className="flex flex-row flex-wrap items-center justify-between gap-2 pt-2">
            <Typography
              className={fontClassName.className}
              sx={{ fontSize: 14, color: muted }}
            >
              {t('paginationRange', {
                from: (page - 1) * PAGE_SIZE + 1,
                to: Math.min(page * PAGE_SIZE, total),
                total,
              })}
            </Typography>
            {pageCount > 1 && (
              <Pagination
                count={pageCount}
                page={page}
                onChange={(_event, value) => setPage(value)}
                color="primary"
                showFirstButton
                showLastButton
                siblingCount={isMdUp ? 1 : 0}
                size={isMdUp ? 'medium' : 'small'}
              />
            )}
          </Box>
        )}
      </Box>

      {formOpen && (
        <ListingForm
          listing={editing}
          brands={brands}
          onClose={() => {
            setFormOpen(false);
            setEditing(undefined);
          }}
          onSaved={() => {
            setFormOpen(false);
            setEditing(undefined);
            showSnackbar(t('secondHandSaved'), 'success');
            triggerReload();
          }}
        />
      )}

      {deleting && (
        <DeleteDialog
          title={t('secondHandDeleteTitle')}
          description={t('secondHandDeleteText')}
          handleClose={() => setDeleting(null)}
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
