import { canViewAdminPanel, isStaffGrade } from '@/lib/roles';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import VariantBadge from '@/pages/components/VariantBadge';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import {
  deliveryFeeLabel,
  isClosedOrder,
  isPickupOrder,
  isCancelledOrder,
  orderDeliveryFee,
  orderItemsSubtotal,
  showDeliveryFee,
} from '@/pages/lib/orderDelivery';
import { parseOrderVariant } from '@/pages/product/utils';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { SnackbarProps } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { parseName } from '@/pages/lib/utils';
import { userOrdersDetailClasses } from '@/styles/classMaps/userOrders';
import { fontClassName } from '@/styles/theme';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Snackbar,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { UserOrder, UserOrderStatus } from '@prisma/client';
import { formatDate } from '@/pages/orders/lib/utils';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';
import OrderBackButton from './components/OrderBackButton';
import OrderContactButton from './components/OrderContactButton';
import OrderStatusBadge from './components/OrderStatusBadge';
import UpdateDeliveryPriceDialog from './components/UpdateDeliveryPriceDialog';
import UpdateNotesDialog from './components/UpdateNotesDialog';
import UpdateStatusDialog from './components/UpdateStatusDialog';
import {
  getOrderDetail,
  updateAdminNotes,
  updateDeliveryPrice,
  updateOrderStatus,
} from './lib/apiUtils';

export const getServerSideProps = adminServerSideProps();

export default function UserOrderDetailPage() {
  const router = useRouter();
  const { id } = router.query;
  const { user, accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const t = useTranslations();
  const platform = usePlatform();

  const [order, setOrder] = useState<
    | (UserOrder & {
        items: Array<{
          id: string;
          quantity: number;
          productName: string;
          productPrice: string;
          selectedVariant?: string | null;
        }>;
        user?: {
          name: string;
          email: string;
          phoneNumber: string | null;
          address: string | null;
        } | null;
      })
    | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [snackbarOpen, setSnackbarOpen] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState<SnackbarProps>();
  const [statusDialogOpen, setStatusDialogOpen] = useState(false);
  const [notesDialogOpen, setNotesDialogOpen] = useState(false);
  const [deliveryPriceDialogOpen, setDeliveryPriceDialogOpen] = useState(false);

  const fetchOrder = async () => {
    if (!accessToken || !id || typeof id !== 'string') return;

    setLoading(true);
    try {
      const result = await getOrderDetail({
        accessToken,
        orderId: id,
        fetchWithCreds,
      });

      if (result.success && result.data) {
        setOrder(result.data as typeof order);
      } else {
        setSnackbarOpen(true);
        setSnackbarMessage({
          message: result.message || 'fetchOrderError',
          severity: 'error',
        });
      }
    } catch (error) {
      console.error('Error fetching order:', error);
      setSnackbarOpen(true);
      setSnackbarMessage({
        message: 'fetchOrderError',
        severity: 'error',
      });
    } finally {
      setLoading(false);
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

    if (id) {
      fetchOrder();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, accessToken, id]);

  const handleStatusUpdate = async (
    status: UserOrderStatus,
    adminNotes?: string,
    cancellationReason?: string,
  ) => {
    if (!accessToken || !id || typeof id !== 'string' || !order) return;

    const updated = await updateOrderStatus({
      accessToken,
      orderId: id,
      status,
      adminNotes,
      cancellationReason,
      fetchWithCreds,
      setSnackbarMessage,
      setSnackbarOpen,
    });

    if (updated) {
      // Refetch to get full order with items
      await fetchOrder();
    }
  };

  const handleNotesUpdate = async (adminNotes: string) => {
    if (!accessToken || !id || typeof id !== 'string' || !order) return;

    const updated = await updateAdminNotes({
      accessToken,
      orderId: id,
      adminNotes,
      fetchWithCreds,
      setSnackbarMessage,
      setSnackbarOpen,
    });

    if (updated) {
      // Refetch to get full order with items
      await fetchOrder();
    }
  };

  const handleDeliveryPriceUpdate = async (deliveryPrice: number) => {
    if (!accessToken || !id || typeof id !== 'string' || !order) return false;

    const updated = await updateDeliveryPrice({
      accessToken,
      orderId: id,
      deliveryPrice,
      fetchWithCreds,
      setSnackbarMessage,
      setSnackbarOpen,
    });

    if (!updated) return false;
    await fetchOrder();
    return true;
  };

  if (loading) {
    return (
      <AdminLayout titleKey="orderDetails">
        <Box
          sx={{
            p: platform === 'web' ? 2 : 1,
          }}
          className="flex justify-center items-center py-12"
        >
          <CircularProgress />
        </Box>
      </AdminLayout>
    );
  }

  if (!order) {
    return (
      <AdminLayout titleKey="orderDetails">
        <Box sx={{ p: platform === 'web' ? 2 : 1 }}>
          <OrderBackButton />
          <Box className="flex justify-center items-center py-12">
            <Typography className={fontClassName.className}>
              {t('noOrdersFound')}
            </Typography>
          </Box>
        </Box>
      </AdminLayout>
    );
  }

  // Registered orders keep a `user` relation; guest orders only carry the
  // snapshot name and the guest session id.
  const isGuest = !order.userId && !!order.guestSessionId;
  const isPickup = isPickupOrder(order);
  const itemsSubtotal = orderItemsSubtotal(order.items);
  const canSetDeliveryPrice = !isPickup && !isClosedOrder(order);
  // A Helper looks only: the actions and their dialogs are staff's.
  const canEdit = isStaffGrade(user?.grade);

  return (
    <AdminLayout titleKey="orderDetails">
      <Box sx={{ px: platform === 'web' ? 2 : 1, pt: 1 }}>
        <OrderBackButton />
      </Box>
      {canViewAdminPanel(user?.grade) && (
        <Box
          sx={{
            p: platform === 'web' ? 2 : 1,
          }}
          className={userOrdersDetailClasses.box[platform]}
        >
          <Box className={userOrdersDetailClasses.header[platform]}>
            <Box>
              <Typography
                className={`${fontClassName.className} ${userOrdersDetailClasses.orderNumber[platform]}`}
              >
                {order.orderNumber}
              </Typography>
              <Box className="mt-2">
                <OrderStatusBadge status={order.status} />
              </Box>
            </Box>
            {canEdit && (
              <Box className={userOrdersDetailClasses.actionButtons[platform]}>
                <OrderContactButton
                  order={order}
                  onError={() => {
                    setSnackbarMessage({
                      message: 'chatOpenFailed',
                      severity: 'error',
                    });
                    setSnackbarOpen(true);
                  }}
                />
                <Button
                  variant="outlined"
                  onClick={() => setStatusDialogOpen(true)}
                  sx={{ textTransform: 'none' }}
                >
                  {t('updateStatus')}
                </Button>
                <Button
                  variant="outlined"
                  onClick={() => setNotesDialogOpen(true)}
                  sx={{ textTransform: 'none' }}
                >
                  {t('updateNotes')}
                </Button>
                {canSetDeliveryPrice && (
                  <Button
                    variant="outlined"
                    onClick={() => setDeliveryPriceDialogOpen(true)}
                    sx={{ textTransform: 'none' }}
                  >
                    {t('setDeliveryPrice')}
                  </Button>
                )}
              </Box>
            )}
          </Box>

          {/* Customer Information */}
          <Box className={userOrdersDetailClasses.section[platform]}>
            <Typography
              className={`${fontClassName.className} ${userOrdersDetailClasses.sectionTitle[platform]}`}
            >
              {t('customerInfo')}
            </Typography>
            {isGuest && (
              <Box className={userOrdersDetailClasses.infoRowBox[platform]}>
                <Box className={userOrdersDetailClasses.infoRow[platform]}>
                  <Typography
                    className={`${fontClassName.className} ${userOrdersDetailClasses.infoLabel[platform]}`}
                  >
                    {t('userName')}:
                  </Typography>
                  <Typography
                    className={`${fontClassName.className} ${userOrdersDetailClasses.infoValue[platform]}`}
                  >
                    {order.userName || '-'} ({t('guest')})
                  </Typography>
                </Box>
              </Box>
            )}
            {order.user && (
              <Box className={userOrdersDetailClasses.infoRowBox[platform]}>
                <Box className={userOrdersDetailClasses.infoRow[platform]}>
                  <Typography
                    className={`${fontClassName.className} ${userOrdersDetailClasses.infoLabel[platform]}`}
                  >
                    {t('userName')}:
                  </Typography>
                  <Typography
                    className={`${fontClassName.className} ${userOrdersDetailClasses.infoValue[platform]}`}
                  >
                    {order.user.name}
                  </Typography>
                </Box>
                <Box className={userOrdersDetailClasses.infoRow[platform]}>
                  <Typography
                    className={`${fontClassName.className} ${userOrdersDetailClasses.infoLabel[platform]}`}
                  >
                    {t('userEmail')}:
                  </Typography>
                  <Typography
                    className={`${fontClassName.className} ${userOrdersDetailClasses.infoValue[platform]}`}
                  >
                    {order.userEmail || order.user?.email || '-'}
                  </Typography>
                </Box>
                {order.user?.phoneNumber && (
                  <Box className={userOrdersDetailClasses.infoRow[platform]}>
                    <Typography
                      className={`${fontClassName.className} ${userOrdersDetailClasses.infoLabel[platform]}`}
                    >
                      {t('userPhone')}:
                    </Typography>
                    <Typography
                      className={`${fontClassName.className} ${userOrdersDetailClasses.infoValue[platform]}`}
                    >
                      {order.user.phoneNumber}
                    </Typography>
                  </Box>
                )}
              </Box>
            )}
            <Box className={userOrdersDetailClasses.infoRow[platform]}>
              <Typography
                className={`${fontClassName.className} ${userOrdersDetailClasses.infoLabel[platform]}`}
              >
                {t('deliveryMethod')}:
              </Typography>
              <Typography
                className={`${fontClassName.className} ${userOrdersDetailClasses.infoValue[platform]}`}
              >
                {isPickup ? t('pickupYourself') : t('courierDelivery')}
              </Typography>
            </Box>
            {!isPickup && (
              <Box className={userOrdersDetailClasses.infoRow[platform]}>
                <Typography
                  className={`${fontClassName.className} ${userOrdersDetailClasses.infoLabel[platform]}`}
                >
                  {t('deliveryAddress')}:
                </Typography>
                <Typography
                  className={`${fontClassName.className} ${userOrdersDetailClasses.infoValue[platform]}`}
                >
                  {order.deliveryAddress}
                </Typography>
              </Box>
            )}
            <Box className={userOrdersDetailClasses.infoRow[platform]}>
              <Typography
                className={`${fontClassName.className} ${userOrdersDetailClasses.infoLabel[platform]}`}
              >
                {t('deliveryPhone')}:
              </Typography>
              <Typography
                className={`${fontClassName.className} ${userOrdersDetailClasses.infoValue[platform]}`}
              >
                {order.deliveryPhone}
              </Typography>
            </Box>
            {order.notes && (
              <Box className={userOrdersDetailClasses.infoRow[platform]}>
                <Typography
                  className={`${fontClassName.className} ${userOrdersDetailClasses.infoLabel[platform]}`}
                >
                  {t('notes')}:
                </Typography>
                <Typography
                  className={`${fontClassName.className} ${userOrdersDetailClasses.infoValue[platform]}`}
                >
                  {order.notes}
                </Typography>
              </Box>
            )}
          </Box>

          {/* Order Items */}
          <Box className={userOrdersDetailClasses.section[platform]}>
            <Typography
              className={`${fontClassName.className} ${userOrdersDetailClasses.sectionTitle[platform]}`}
            >
              {t('orderItems')}
            </Typography>
            <TableContainer
              className={userOrdersDetailClasses.itemsTable[platform]}
            >
              <Table>
                <TableHead>
                  <TableRow>
                    <TableCell>
                      <Typography
                        className={fontClassName.className}
                        fontWeight={600}
                      >
                        {t('product')}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography
                        className={fontClassName.className}
                        fontWeight={600}
                      >
                        {t('quantity')}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography
                        className={fontClassName.className}
                        fontWeight={600}
                      >
                        {t('price')}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography
                        className={fontClassName.className}
                        fontWeight={600}
                      >
                        {t('subtotal')}
                      </Typography>
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {order.items.map((item) => {
                    const itemPrice = parseFloat(item.productPrice) || 0;
                    const subtotal = itemPrice * item.quantity;
                    return (
                      <TableRow key={item.id}>
                        <TableCell>
                          <Typography className={fontClassName.className}>
                            {parseName(item.productName, router.locale ?? 'tk')}
                          </Typography>
                          {item.selectedVariant && (
                            <VariantBadge
                              {...parseOrderVariant(item.selectedVariant)}
                            />
                          )}
                        </TableCell>
                        <TableCell>
                          <Typography className={fontClassName.className}>
                            {item.quantity}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography className={fontClassName.className}>
                            {item.productPrice} TMT
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography className={fontClassName.className}>
                            {subtotal.toFixed(2)} TMT
                          </Typography>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  <TableRow>
                    <TableCell colSpan={3}>
                      <Typography className={fontClassName.className}>
                        {t('subtotal')}:
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography className={fontClassName.className}>
                        {itemsSubtotal.toFixed(2)} TMT
                      </Typography>
                    </TableCell>
                  </TableRow>
                  {showDeliveryFee(order) && (
                    <TableRow>
                      <TableCell colSpan={3}>
                        <Typography className={fontClassName.className}>
                          {t('deliveryPrice')}:
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <Typography className={fontClassName.className}>
                          {deliveryFeeLabel(order, t)}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                  <TableRow>
                    <TableCell colSpan={3}>
                      <Typography
                        className={fontClassName.className}
                        fontWeight={600}
                      >
                        {t('orderTotal')}:
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography
                        className={fontClassName.className}
                        fontWeight={600}
                      >
                        {order.totalPrice} TMT
                      </Typography>
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </TableContainer>
          </Box>

          {/* Order Metadata */}
          <Box className={userOrdersDetailClasses.section[platform]}>
            <Typography
              className={`${fontClassName.className} ${userOrdersDetailClasses.sectionTitle[platform]}`}
            >
              {t('orderStatus')}
            </Typography>
            <Box className={userOrdersDetailClasses.infoRow[platform]}>
              <Typography
                className={`${fontClassName.className} ${userOrdersDetailClasses.infoLabel[platform]}`}
              >
                {t('createdAt')}:
              </Typography>
              <Typography
                className={`${fontClassName.className} ${userOrdersDetailClasses.infoValue[platform]}`}
              >
                {formatDate(order.createdAt, platform, router.locale)}
              </Typography>
            </Box>
            <Box className={userOrdersDetailClasses.infoRow[platform]}>
              <Typography
                className={`${fontClassName.className} ${userOrdersDetailClasses.infoLabel[platform]}`}
              >
                {t('updatedAt')}:
              </Typography>
              <Typography
                className={`${fontClassName.className} ${userOrdersDetailClasses.infoValue[platform]}`}
              >
                {formatDate(order.updatedAt, platform, router.locale)}
              </Typography>
            </Box>
            {isCancelledOrder(order) && order.cancelledAt && (
              <Box className={userOrdersDetailClasses.infoRow[platform]}>
                <Typography
                  className={`${fontClassName.className} ${userOrdersDetailClasses.infoLabel[platform]}`}
                >
                  {t('cancelledAt')}:
                </Typography>
                <Typography
                  className={`${fontClassName.className} ${userOrdersDetailClasses.infoValue[platform]}`}
                >
                  {formatDate(order.cancelledAt, platform, router.locale)}
                </Typography>
              </Box>
            )}
            {isCancelledOrder(order) && order.cancellationReason && (
              <Box className={userOrdersDetailClasses.infoRow[platform]}>
                <Typography
                  className={`${fontClassName.className} ${userOrdersDetailClasses.infoLabel[platform]}`}
                >
                  {t('cancellationReason')}:
                </Typography>
                <Typography
                  className={`${fontClassName.className} ${userOrdersDetailClasses.infoValue[platform]}`}
                >
                  {order.cancellationReason}
                </Typography>
              </Box>
            )}
            {order.adminNotes && (
              <Box className={userOrdersDetailClasses.infoRow[platform]}>
                <Typography
                  className={`${fontClassName.className} ${userOrdersDetailClasses.infoLabel[platform]}`}
                >
                  {t('adminNotes')}:
                </Typography>
                <Typography
                  className={`${fontClassName.className} ${userOrdersDetailClasses.infoValue[platform]}`}
                >
                  {order.adminNotes}
                </Typography>
              </Box>
            )}
          </Box>

          {canEdit && (
            <>
              <UpdateStatusDialog
                open={statusDialogOpen}
                onClose={() => setStatusDialogOpen(false)}
                onSubmit={handleStatusUpdate}
                currentStatus={order.status}
                currentNotes={order.adminNotes}
              />

              <UpdateNotesDialog
                open={notesDialogOpen}
                onClose={() => setNotesDialogOpen(false)}
                onSubmit={handleNotesUpdate}
                currentNotes={order.adminNotes}
              />

              <UpdateDeliveryPriceDialog
                open={deliveryPriceDialogOpen}
                onClose={() => setDeliveryPriceDialogOpen(false)}
                onSubmit={handleDeliveryPriceUpdate}
                subtotal={itemsSubtotal}
                currentPrice={orderDeliveryFee(order)}
                guestPhone={order.userId ? undefined : order.deliveryPhone}
              />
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
