import { canViewAdminPanel } from '@/lib/roles';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { SnackbarProps } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { userOrdersIndexClasses } from '@/styles/classMaps/userOrders';
import { fontClassName } from '@/styles/theme';
import {
  Alert,
  Box,
  CircularProgress,
  MenuItem,
  Pagination,
  Select,
  Snackbar,
  Typography,
} from '@mui/material';
import { UserOrder, UserOrderStatus } from '@prisma/client';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';
import OrderCard from './components/OrderCard';
import OrderFilters from './components/OrderFilters';
import OrderTable from './components/OrderTable';
import { getOrdersList } from './lib/apiUtils';

export const getServerSideProps = adminServerSideProps();

// The `?status=` of a typed or linked address. Anything unknown means all orders.
const parseStatus = (value: unknown) =>
  Object.values(UserOrderStatus).find((status) => status === value);

export default function UserOrdersPage() {
  const router = useRouter();
  const { user, accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const t = useTranslations();
  const platform = usePlatform();

  const [orders, setOrders] = useState<
    (UserOrder & {
      user?: {
        name: string;
        phoneNumber: string | null;
      };
    })[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [snackbarOpen, setSnackbarOpen] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState<SnackbarProps>();

  // Filters
  const [status, setStatus] = useState(() => parseStatus(router.query.status));
  const [searchKeyword, setSearchKeyword] = useState('');
  const [debouncedSearchKeyword, setDebouncedSearchKeyword] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Pagination
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const latestRequest = useRef(0);

  const fetchOrders = async () => {
    if (!accessToken) return;

    latestRequest.current += 1;
    const request = latestRequest.current;
    setLoading(true);
    try {
      const result = await getOrdersList({
        accessToken,
        status,
        searchKeyword: debouncedSearchKeyword || undefined,
        dateFrom,
        dateTo,
        page,
        limit,
        fetchWithCreds,
      });
      // A newer request has started: this answer is for old filters.
      if (request !== latestRequest.current) return;

      if (result.success && result.data) {
        setOrders(result.data.orders);
        setTotalPages(result.data.pagination.totalPages);
        setTotal(result.data.pagination.total);
      } else {
        setSnackbarOpen(true);
        setSnackbarMessage({
          message: result.message || 'fetchOrdersError',
          severity: 'error',
        });
      }
    } catch (error) {
      if (request !== latestRequest.current) return;
      console.error('Error fetching orders:', error);
      setSnackbarOpen(true);
      setSnackbarMessage({
        message: 'fetchOrdersError',
        severity: 'error',
      });
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!user) {
      return;
    }

    if (!canViewAdminPanel(user.grade)) {
      router.push('/');
      return;
    }

    fetchOrders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    user,
    accessToken,
    page,
    limit,
    status,
    debouncedSearchKeyword,
    dateFrom,
    dateTo,
  ]);

  // Follow the address when it changes while the page is already open
  useEffect(() => {
    setStatus(parseStatus(router.query.status));
    setPage(1);
  }, [router.query.status]);

  // Debounce search keyword
  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchKeyword === debouncedSearchKeyword) return;
      setDebouncedSearchKeyword(searchKeyword);
      setPage(1);
    }, 300);

    return () => clearTimeout(timer);
  }, [searchKeyword, debouncedSearchKeyword]);

  const handleClearFilters = () => {
    setStatus(undefined);
    setSearchKeyword('');
    setDebouncedSearchKeyword('');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  // Changing a filter goes back to page 1 in the same render: one request.
  const changeFilter =
    <T,>(setValue: (value: T) => void) =>
    (value: T) => {
      setValue(value);
      setPage(1);
    };

  return (
    <AdminLayout titleKey="adminNavOrders">
      {canViewAdminPanel(user?.grade) && (
        <Box
          sx={{
            p: platform === 'web' ? 2 : 1,
          }}
          className={userOrdersIndexClasses.box[platform]}
        >
          <Box
            className={`${userOrdersIndexClasses.header[platform]} ${
              platform === 'mobile' ? 'hidden' : ''
            }`}
          >
            <Typography
              className={`${fontClassName.className} ${userOrdersIndexClasses.title[platform]}`}
            >
              {t('userOrders')}
            </Typography>
          </Box>

          <OrderFilters
            status={status}
            searchKeyword={searchKeyword}
            dateFrom={dateFrom}
            dateTo={dateTo}
            onStatusChange={changeFilter(setStatus)}
            onSearchKeywordChange={setSearchKeyword}
            onDateFromChange={changeFilter(setDateFrom)}
            onDateToChange={changeFilter(setDateTo)}
            onClear={handleClearFilters}
          />

          {loading && (
            <Box className="flex justify-center items-center py-12">
              <CircularProgress />
            </Box>
          )}
          {!loading && orders.length === 0 && (
            <Box className={userOrdersIndexClasses.emptyState[platform]}>
              <Typography className={fontClassName.className}>
                {t('noOrdersFound')}
              </Typography>
            </Box>
          )}
          {!loading && orders.length > 0 && (
            <>
              {platform === 'web' && <OrderTable orders={orders} />}
              {platform === 'mobile' && (
                <Box className="flex flex-col">
                  {orders.map((order) => (
                    <OrderCard key={order.id} order={order} />
                  ))}
                </Box>
              )}

              <Box className={userOrdersIndexClasses.pagination[platform]}>
                <Box className="flex flex-row items-center gap-2">
                  <Typography className={fontClassName.className}>
                    {t('itemsPerPage')}:
                  </Typography>
                  <Select
                    value={limit}
                    onChange={(e) => {
                      setLimit(Number(e.target.value));
                      setPage(1);
                    }}
                    size="small"
                    sx={{ minWidth: 80 }}
                  >
                    <MenuItem value={20}>20</MenuItem>
                    <MenuItem value={50}>50</MenuItem>
                    <MenuItem value={100}>100</MenuItem>
                  </Select>
                </Box>

                <Pagination
                  count={totalPages}
                  page={page}
                  onChange={(_, newPage) => setPage(newPage)}
                  color="primary"
                />

                <Typography className={fontClassName.className}>
                  {t('page')} {page} {t('of')} {totalPages} ({total}{' '}
                  {t('total').toLowerCase()})
                </Typography>
              </Box>
            </>
          )}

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
