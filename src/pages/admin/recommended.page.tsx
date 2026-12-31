import type { RecommendedProductItem } from '@/pages/api/product/recommended.page';
import { canViewAdminPanel, isStaffGrade } from '@/lib/roles';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import ListingOrderTab from '@/pages/components/ListingOrderTab';
import SortableProductList, {
  ProductThumbnail,
} from '@/pages/components/SortableProductList';
import { fetchProducts } from '@/pages/lib/apis';
import {
  DEFAULT_LOCALE,
  RECOMMENDED_PRODUCTS_MAX,
} from '@/pages/lib/constants';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { parseName } from '@/pages/lib/utils';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  InputAdornment,
  Snackbar,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useRef, useState } from 'react';

type SnackbarSeverity = 'error' | 'warning' | 'success';

export const getServerSideProps = adminServerSideProps();

const move = <T,>(list: T[], from: number, to: number): T[] => {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
};

const sameOrder = (a: RecommendedProductItem[], b: RecommendedProductItem[]) =>
  a.length === b.length && a.every((item, i) => item.id === b[i].id);

const SEARCH_DEBOUNCE_MS = 300;

const LISTING_ORDER_TAB = 'order';

export default function RecommendedProductsAdminPage() {
  const router = useRouter();
  const t = useTranslations();
  const locale = router.locale ?? DEFAULT_LOCALE;
  const { user, accessToken, isLoading: isUserLoading } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const tab =
    router.query.tab === LISTING_ORDER_TAB ? LISTING_ORDER_TAB : 'recommended';

  // `saved` mirrors the server; `items` is the admin's working copy, so Save
  // only lights up once they actually differ.
  const [saved, setSaved] = useState<RecommendedProductItem[]>([]);
  const [items, setItems] = useState<RecommendedProductItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<RecommendedProductItem[]>([]);
  const [searching, setSearching] = useState(false);
  const searchToken = useRef(0);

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
  // A Helper only looks: every control that changes the lists stays hidden.
  const canEdit = isStaffGrade(user?.grade);
  const isDirty = !sameOrder(items, saved);
  const isFull = items.length >= RECOMMENDED_PRODUCTS_MAX;

  // Read through a ref: a silent token refresh must not rebuild `load` and
  // re-run the initial fetch, which would overwrite unsaved edits.
  const accessTokenRef = useRef(accessToken);
  accessTokenRef.current = accessToken;
  const hasAccessToken = accessToken != null;

  const load = useCallback(async () => {
    const token = accessTokenRef.current;
    if (!token) return;
    setLoading(true);
    try {
      const res = await fetchWithCreds<RecommendedProductItem[]>({
        accessToken: token,
        path: '/api/product/recommended',
        method: 'GET',
      });
      if (res.success && res.data != null) {
        setSaved(res.data);
        setItems(res.data);
      } else {
        showSnackbar(t('recommendedLoadError'), 'error');
      }
    } catch {
      showSnackbar(t('recommendedLoadError'), 'error');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchWithCreds]);

  // Once, when the page becomes usable; the booleans only ever flip to true.
  useEffect(() => {
    if (isAuthorized && hasAccessToken) load();
  }, [isAuthorized, hasAccessToken, load]);

  // Debounced, and a slower earlier response can't overwrite a newer one.
  useEffect(() => {
    const term = query.trim();
    searchToken.current += 1;
    const token = searchToken.current;
    if (term.length < 2) {
      setResults([]);
      setSearching(false);
      return undefined;
    }
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        // The staff token brings in products without a photo too; picking
        // one is allowed, it just stays off home until it gets an image.
        const products = await fetchProducts({
          searchKeyword: term,
          staffToken: accessTokenRef.current,
          adminPanel: true,
        });
        if (token !== searchToken.current) return;
        setResults(
          products.map((product) => ({
            id: product.id,
            slug: product.slug,
            name: product.name,
            imgUrl: product.imgUrls[0] ?? null,
            isOutOfStock: product.outOfStockAt != null,
          })),
        );
      } catch {
        if (token === searchToken.current) setResults([]);
      } finally {
        if (token === searchToken.current) setSearching(false);
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  // Leaving with unsaved changes would silently drop the new order.
  useEffect(() => {
    if (!isDirty) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Older browsers only show the prompt when returnValue is set.
      // eslint-disable-next-line no-param-reassign
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isDirty]);

  if (!isUserLoading && !isAuthorized) {
    router.push('/');
  }
  if (isUserLoading || !isAuthorized) {
    return null;
  }

  const pickedIds = new Set(items.map(({ id }) => id));

  const add = (product: RecommendedProductItem) => {
    if (pickedIds.has(product.id) || isFull) return;
    setItems((prev) => [...prev, product]);
  };

  const remove = (index: number) =>
    setItems((prev) => prev.filter((_, i) => i !== index));

  const reorder = (from: number, to: number) => {
    if (from === to || to < 0 || to >= items.length) return;
    setItems((prev) => move(prev, from, to));
  };

  const handleSave = async () => {
    if (!accessToken) return;
    setSaving(true);
    try {
      const res = await fetchWithCreds<RecommendedProductItem[]>({
        accessToken,
        path: '/api/product/recommended',
        method: 'PUT',
        body: { productIds: items.map(({ id }) => id) },
      });
      if (res.success && res.data != null) {
        setSaved(res.data);
        setItems(res.data);
        showSnackbar(t('recommendedSaved'), 'success');
      } else if (res.message === 'productNotFound') {
        // Someone deleted a pick meanwhile; show the list as it now stands.
        showSnackbar(t('recommendedProductGone'), 'warning');
        await load();
      } else {
        showSnackbar(t('recommendedSaveError'), 'error');
      }
    } catch {
      showSnackbar(t('recommendedSaveError'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminLayout titleKey="recommended">
      <Box
        sx={{
          pb: 4,
          maxWidth: 900,
        }}
        className="flex flex-col gap-5 w-full"
      >
        <Tabs
          value={tab}
          onChange={(_, value: string) =>
            router.replace(
              {
                pathname: router.pathname,
                query: value === LISTING_ORDER_TAB ? { tab: value } : {},
              },
              undefined,
              { shallow: true },
            )
          }
          sx={{ borderBottom: 1, borderColor: 'divider' }}
        >
          <Tab
            value="recommended"
            label={t('recommendedProducts')}
            sx={{ textTransform: 'none' }}
          />
          <Tab
            value={LISTING_ORDER_TAB}
            label={t('listingOrderTab')}
            sx={{ textTransform: 'none' }}
          />
        </Tabs>

        <Box sx={{ display: tab === LISTING_ORDER_TAB ? 'block' : 'none' }}>
          <ListingOrderTab
            accessToken={accessToken}
            showSnackbar={showSnackbar}
            readOnly={!canEdit}
          />
        </Box>

        <Box
          sx={{ display: tab === LISTING_ORDER_TAB ? 'none' : 'flex' }}
          className="flex-col gap-5"
        >
          <Box className="flex flex-row items-center justify-between gap-2 flex-wrap">
            <Box className="flex flex-row items-center gap-2">
              <Typography fontSize={13} color="text.secondary">
                {items.length}/{RECOMMENDED_PRODUCTS_MAX}
              </Typography>
            </Box>
            {canEdit && (
              <Box className="flex flex-row items-center gap-2">
                {isDirty && (
                  <Button
                    sx={{ textTransform: 'none' }}
                    disabled={saving}
                    onClick={() => setItems(saved)}
                  >
                    {t('cancel')}
                  </Button>
                )}
                <Button
                  variant="contained"
                  sx={{ textTransform: 'none', minWidth: 96 }}
                  disabled={!isDirty || saving}
                  onClick={handleSave}
                >
                  {saving ? <CircularProgress size={20} /> : t('save')}
                </Button>
              </Box>
            )}
          </Box>

          <Typography fontSize={13} color="text.secondary">
            {t('recommendedProductsHint')}
          </Typography>

          {canEdit && (
            <Box className="flex flex-col gap-2">
              <TextField
                size="small"
                fullWidth
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('recommendedSearchPlaceholder')}
                disabled={isFull}
                helperText={
                  isFull
                    ? t('recommendedLimitReached', {
                        max: RECOMMENDED_PRODUCTS_MAX,
                      })
                    : undefined
                }
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <Search size={18} />
                    </InputAdornment>
                  ),
                  endAdornment: searching ? (
                    <InputAdornment position="end">
                      <CircularProgress size={16} />
                    </InputAdornment>
                  ) : undefined,
                }}
              />
              {query.trim().length >= 2 && !searching && (
                <Box className="flex flex-col border border-[#eee] rounded-[10px] max-h-[320px] overflow-y-auto">
                  {results.length === 0 && (
                    <Typography
                      fontSize={13}
                      color="text.secondary"
                      sx={{ p: 2 }}
                    >
                      {t('noProductsFound')}
                    </Typography>
                  )}
                  {results.map((product) => {
                    const picked = pickedIds.has(product.id);
                    return (
                      <Box
                        key={product.id}
                        className="flex flex-row items-center gap-3 px-3 py-2 border-b border-[#f3f3f3] last:border-b-0"
                      >
                        <ProductThumbnail imgUrl={product.imgUrl} size={40} />
                        <Typography
                          fontSize={14}
                          className="flex-1 min-w-0 truncate"
                        >
                          {parseName(product.name, locale)}
                        </Typography>
                        {product.isOutOfStock && (
                          <Chip size="small" label={t('outOfStock')} />
                        )}
                        <Button
                          size="small"
                          variant={picked ? 'text' : 'outlined'}
                          disabled={picked || isFull}
                          sx={{ textTransform: 'none', flexShrink: 0 }}
                          onClick={() => add(product)}
                        >
                          {picked ? t('recommendedAdded') : t('add')}
                        </Button>
                      </Box>
                    );
                  })}
                </Box>
              )}
            </Box>
          )}

          <Divider />

          {loading && (
            <Box className="flex justify-center py-10">
              <CircularProgress />
            </Box>
          )}

          {!loading && items.length === 0 && (
            <Typography color="text.secondary">
              {/* The empty text points at the search box only staff have. */}
              {t(canEdit ? 'recommendedEmpty' : 'noProductsFound')}
            </Typography>
          )}

          {!loading && items.length > 0 && (
            <SortableProductList
              items={items}
              readOnly={!canEdit}
              imgUrl={(item) => item.imgUrl}
              onReorder={reorder}
              onRemove={(_, index) => remove(index)}
              renderLeading={(_, index) => (
                <Typography
                  fontWeight={600}
                  fontSize={14}
                  sx={{ width: 24, textAlign: 'center', flexShrink: 0 }}
                >
                  {index + 1}
                </Typography>
              )}
              renderDetails={(item) => (
                <>
                  <Typography fontSize={14} className="truncate">
                    {parseName(item.name, locale)}
                  </Typography>
                  {item.imgUrl == null && (
                    <Typography fontSize={12} color="warning.main">
                      {t('recommendedHiddenNoImage')}
                    </Typography>
                  )}
                  {item.isOutOfStock && (
                    <Typography fontSize={12} color="warning.main">
                      {t('recommendedHiddenOutOfStock')}
                    </Typography>
                  )}
                </>
              )}
            />
          )}
        </Box>
      </Box>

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
