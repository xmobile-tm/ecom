import { usePlatform } from '@/pages/lib/PlatformContext';
import { userOrdersComponentClasses } from '@/styles/classMaps/userOrders/components';
import { fontClassName } from '@/styles/theme';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { UserOrder } from '@prisma/client';
import { formatDate } from '@/pages/orders/lib/utils';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import OrderStatusBadge from './OrderStatusBadge';

interface OrderTableProps {
  orders: (UserOrder & {
    user?: {
      name: string;
      phoneNumber: string | null;
    };
  })[];
}

export default function OrderTable({ orders }: OrderTableProps) {
  const router = useRouter();
  const t = useTranslations();
  const platform = usePlatform();

  if (platform === 'mobile') {
    return null; // Use OrderCard for mobile
  }

  return (
    <TableContainer>
      <Table>
        <TableHead>
          <TableRow>
            <TableCell>
              <Typography className={fontClassName.className} fontWeight={600}>
                {t('orderNumber')}
              </Typography>
            </TableCell>
            <TableCell>
              <Typography className={fontClassName.className} fontWeight={600}>
                {t('userName')}
              </Typography>
            </TableCell>
            <TableCell>
              <Typography className={fontClassName.className} fontWeight={600}>
                {t('orderStatus')}
              </Typography>
            </TableCell>
            <TableCell>
              <Typography className={fontClassName.className} fontWeight={600}>
                {t('orderTotal')}
              </Typography>
            </TableCell>
            <TableCell>
              <Typography className={fontClassName.className} fontWeight={600}>
                {t('createdAt')}
              </Typography>
            </TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {orders.map((order) => (
            <TableRow
              key={order.id}
              className={userOrdersComponentClasses.tableRow[platform]}
              onClick={() => router.push(`/admin/orders/${order.id}`)}
            >
              <TableCell>
                <Typography className={fontClassName.className}>
                  {order.orderNumber}
                </Typography>
              </TableCell>
              <TableCell>
                <Typography className={fontClassName.className}>
                  {order.userName || order.user?.name || '-'}
                </Typography>
              </TableCell>
              <TableCell>
                <OrderStatusBadge status={order.status} />
              </TableCell>
              <TableCell>
                <Typography className={fontClassName.className}>
                  {order.totalPrice} TMT
                </Typography>
              </TableCell>
              <TableCell>
                <Typography className={fontClassName.className}>
                  {formatDate(order.createdAt, platform, router.locale)}
                </Typography>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
