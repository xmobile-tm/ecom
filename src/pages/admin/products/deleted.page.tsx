import { isHelperGrade } from '@/lib/roles';
import type {
  DeletedProductItem,
  DeletedProductList,
} from '@/pages/api/product/deleted.page';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import RestoreProductPanel, {
  RestoreChoice,
} from '@/pages/components/admin/RestoreProductPanel';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { isHelperRefusal } from '@/pages/lib/helperRefusal';
import { productThumbnailUrl } from '@/pages/lib/mediaUrls';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { serverMessageKey } from '@/pages/lib/serverMessageKey';
import { useUserContext } from '@/pages/lib/UserContext';
import { parseName } from '@/pages/lib/utils';
import { formatDate } from '@/pages/orders/lib/utils';
import { fontClassName, hairline } from '@/styles/theme';
import ImageNotSupportedOutlinedIcon from '@mui/icons-material/ImageNotSupportedOutlined';
import RestoreIcon from '@mui/icons-material/RestoreFromTrashOutlined';
import {
  Alert,
  Box,
  Button,
  Chip,
  Skeleton,
  Snackbar,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';

export const getServerSideProps = adminServerSideProps();

/** The API's page size. */
const PER_PAGE = 20;

type Notice = { key: string; severity: 'success' | 'error' };

function DeletedProductCard({
  product,
  disabled,
  onRestore,
}: {
  product: DeletedProductItem;
  disabled: boolean;
  onRestore: () => void;
}) {
  const t = useTranslations();
  const locale = useRouter().locale ?? 'ru';
  const platform = usePlatform();
  const name = parseName(product.name, locale);
  const image = productThumbnailUrl(product.imgUrl);
  const path = product.category.path
    .map((part) => parseName(part, locale))
    .join(' / ');

  return (
    <Box
      component="li"
      data-testid="deleted-product"
      className={fontClassName.className}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1.5,
        p: 1.5,
        minWidth: 0,
        borderRadius: 2.5,
        border: `1px solid ${hairline}`,
        backgroundColor: '#fff',
        overflowWrap: 'anywhere',
      }}
    >
      <Box sx={{ display: 'flex', gap: 1.5, flex: 1 }}>
        <Box
          sx={{
            width: 72,
            height: 72,
            flexShrink: 0,
            borderRadius: 2,
            overflow: 'hidden',
            backgroundColor: '#F5F5F8',
            display: 'grid',
            placeItems: 'center',
          }}
        >
          {image ? (
            <Box
              component="img"
              src={image}
              alt=""
              loading="lazy"
              sx={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            <ImageNotSupportedOutlinedIcon sx={{ color: '#b9b8c6' }} />
          )}
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h2" sx={{ fontWeight: 600, fontSize: 15 }}>
            {name}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {path}
          </Typography>
          {product.category.deleted && (
            <Chip
              size="small"
              color="warning"
              variant="outlined"
              label={t('categoryDeletedMark')}
              sx={{ my: 0.5 }}
            />
          )}
          <Typography variant="body2" color="text.secondary">
            {product.brand?.name ?? t('noBrand')}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('deletedOn', {
              date: formatDate(product.deletedAt, platform, locale, {
                withTime: false,
              }),
            })}
          </Typography>
        </Box>
      </Box>
      {product.waitingRestore && (
        <Alert severity="info">
          {t('restoreWaitingApproval', {
            name: product.waitingRestore.authorName,
          })}
        </Alert>
      )}
      <Button
        variant="outlined"
        startIcon={<RestoreIcon />}
        disabled={disabled}
        onClick={onRestore}
        aria-label={`${t('restore')}: ${name}`}
        sx={{ minHeight: 44, textTransform: 'none' }}
      >
        {t('restore')}
      </Button>
    </Box>
  );
}

export default function DeletedProductsPage() {
  const t = useTranslations();
  const { user, accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const [page, setPage] = useState(1);
  const [list, setList] = useState<DeletedProductList | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [target, setTarget] = useState<DeletedProductItem | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  const hasToken = Boolean(accessToken);

  useEffect(() => {
    if (!hasToken) return;
    let cancelled = false;
    setFailed(false);
    fetchWithCreds<DeletedProductList>({
      accessToken: tokenRef.current ?? '',
      path: `/api/product/deleted?page=${page}`,
      method: 'GET',
    })
      .then((res) => {
        if (cancelled) return;
        if (!res.success || !res.data) setFailed(true);
        // The last product of the last page was restored.
        else if (res.data.products.length === 0 && page > 1) setPage(page - 1);
        else setList(res.data);
      })
      .catch(() => !cancelled && setFailed(true));
    // eslint-disable-next-line consistent-return
    return () => {
      cancelled = true;
    };
  }, [hasToken, page, attempt, fetchWithCreds]);

  const restore = async (choice: RestoreChoice) => {
    if (!target) return;
    setBusy(true);
    try {
      const res = await fetchWithCreds({
        accessToken: tokenRef.current ?? '',
        path: '/api/product/restore',
        method: 'POST',
        body: { productId: target.id, ...choice },
      });
      if (res.success) {
        setNotice({ key: 'productRestored', severity: 'success' });
      } else if (!isHelperRefusal(res)) {
        // For a Helper's "sent" or "held" the admin layout says what happened.
        setNotice({
          key: serverMessageKey(res.message) ?? 'restoreProductError',
          severity: 'error',
        });
      }
    } catch (error) {
      console.error(error);
      setNotice({ key: 'restoreProductError', severity: 'error' });
    }
    setBusy(false);
    setAsking(false);
    // Whatever the answer, the list may have changed.
    setAttempt((n) => n + 1);
  };

  // The server holds a waiting restore against other Helpers, not against staff.
  const heldByOther = ({ waitingRestore }: DeletedProductItem) =>
    isHelperGrade(user?.grade) &&
    waitingRestore != null &&
    waitingRestore.authorId !== user?.id;

  return (
    <AdminLayout titleKey="deletedProducts">
      <Box className="flex flex-col gap-4 w-full">
        <Typography variant="body2" color="text.secondary">
          {t('deletedProductsSubtitle')}
        </Typography>
        {failed && (
          <Alert
            severity="error"
            action={
              <Button
                color="inherit"
                onClick={() => setAttempt((n) => n + 1)}
                sx={{ minHeight: 44 }}
              >
                {t('approvalRetry')}
              </Button>
            }
          >
            {t('deletedProductsLoadError')}
          </Alert>
        )}
        {!list && !failed && <Skeleton variant="rounded" height={320} />}
        {list && list.products.length === 0 && (
          <Typography>{t('deletedProductsEmpty')}</Typography>
        )}
        {list && list.products.length > 0 && (
          <Box
            component="ul"
            sx={{
              display: 'grid',
              gap: 1.5,
              gridTemplateColumns: {
                xs: 'minmax(0, 1fr)',
                sm: 'repeat(auto-fill, minmax(280px, 1fr))',
              },
              p: 0,
              m: 0,
              listStyle: 'none',
            }}
          >
            {list.products.map((product) => (
              <DeletedProductCard
                key={product.id}
                product={product}
                disabled={busy || heldByOther(product)}
                onRestore={() => {
                  setTarget(product);
                  setAsking(true);
                  setNotice(null);
                }}
              />
            ))}
          </Box>
        )}
        {list && (list.page > 1 || list.hasMore) && (
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 2,
            }}
          >
            <Button
              variant="outlined"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
              sx={{ minHeight: 44, textTransform: 'none' }}
            >
              {t('previous')}
            </Button>
            <Typography variant="body2">
              {`${list.page} / ${Math.ceil(list.total / PER_PAGE)}`}
            </Typography>
            <Button
              variant="outlined"
              disabled={!list.hasMore}
              onClick={() => setPage(page + 1)}
              sx={{ minHeight: 44, textTransform: 'none' }}
            >
              {t('next')}
            </Button>
          </Box>
        )}
      </Box>
      {target && (
        <RestoreProductPanel
          // A fresh form for each product.
          key={target.id}
          product={target}
          open={asking}
          busy={busy}
          onCancel={() => setAsking(false)}
          onConfirm={restore}
        />
      )}
      <Snackbar
        open={notice != null}
        autoHideDuration={notice?.severity === 'success' ? 4000 : null}
        onClose={(_, reason) => {
          if (reason !== 'clickaway') setNotice(null);
        }}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      >
        {notice ? (
          <Alert severity={notice.severity} onClose={() => setNotice(null)}>
            {t(notice.key)}
          </Alert>
        ) : undefined}
      </Snackbar>
    </AdminLayout>
  );
}
