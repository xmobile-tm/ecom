import BASE_URL from '@/lib/ApiEndpoints';
import ChatOrderCard from '@/pages/components/chat/ChatOrderCard';
import ChatProductCard from '@/pages/components/chat/ChatProductCard';
import type {
  ChatOrderRef,
  ChatProductRef,
  ResponseApi,
} from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { chatMeta, hairline, ink, navy } from '@/styles/theme';
import {
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { Search, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';

const SEARCH_DEBOUNCE_MS = 300;

type PickerTab = 'orders' | 'products';

interface PickerSearchFieldProps {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  inputRef?: RefObject<HTMLInputElement>;
}

const PickerSearchField = ({
  value,
  onChange,
  placeholder,
  inputRef,
}: PickerSearchFieldProps) => (
  <TextField
    inputRef={inputRef}
    fullWidth
    size="small"
    placeholder={placeholder}
    value={value}
    onChange={(e) => onChange(e.target.value)}
    inputProps={{ 'aria-label': placeholder }}
    InputProps={{
      startAdornment: (
        <InputAdornment position="start">
          <Search size={16} color={chatMeta} aria-hidden="true" />
        </InputAdornment>
      ),
    }}
    sx={{
      mb: 1.5,
      flexShrink: 0,
      '& .MuiOutlinedInput-root': {
        borderRadius: '12px',
        backgroundColor: '#fff',
        fontSize: '16px',
        '& fieldset': { borderColor: hairline },
        '&:hover fieldset': { borderColor: hairline },
        '&.Mui-focused fieldset': {
          borderColor: navy,
          borderWidth: '1px',
        },
      },
      '& .MuiInputBase-input': {
        fontSize: '16px',
      },
    }}
  />
);

export interface ChatMentionPickerProps {
  open: boolean;
  onClose: () => void;
  sessionId: string;
  onSelectOrder: (order: ChatOrderRef) => void;
  onSelectProduct: (product: ChatProductRef) => void;
  searchOrders?: boolean;
}

const ChatMentionPicker = ({
  open,
  onClose,
  sessionId,
  onSelectOrder,
  onSelectProduct,
  searchOrders = false,
}: ChatMentionPickerProps) => {
  const { accessToken } = useUserContext();
  const t = useTranslations();

  const [tab, setTab] = useState<PickerTab>('orders');
  const [restoreFocus, setRestoreFocus] = useState(true);

  const [orderQuery, setOrderQuery] = useState('');
  const [orders, setOrders] = useState<ChatOrderRef[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(
    Boolean(open && sessionId),
  );
  const [ordersError, setOrdersError] = useState(false);

  const [productQuery, setProductQuery] = useState('');
  const [products, setProducts] = useState<ChatProductRef[]>([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [productsError, setProductsError] = useState(false);

  const [viewKey, setViewKey] = useState(`${open}:${sessionId}`);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const trimmedOrderQueryRef = useRef('');
  trimmedOrderQueryRef.current = orderQuery.trim();
  const orderFetchSeqRef = useRef(0);
  const orderAbortRef = useRef<AbortController | null>(null);
  const orderDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const trimmedQueryRef = useRef('');
  trimmedQueryRef.current = productQuery.trim();
  const productsLoadedRef = useRef(false);
  const pendingProductQueryRef = useRef<{
    query: string;
    token: string | undefined;
  } | null>(null);
  const productFetchSeqRef = useRef(0);
  const productAbortRef = useRef<AbortController | null>(null);
  const productDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset visible state synchronously when opening, closing, or switching
  // sessions so stale orders/products never remain clickable during dialog
  // exit or flash on reopen.
  const currentViewKey = `${open}:${sessionId}`;
  if (viewKey !== currentViewKey) {
    setViewKey(currentViewKey);
    setTab('orders');
    setOrderQuery('');
    setOrders([]);
    setOrdersError(false);
    setOrdersLoading(Boolean(open && sessionId));
    setProductQuery('');
    setProducts([]);
    setProductsLoading(false);
    setProductsError(false);
    if (open) {
      setRestoreFocus(true);
    }
  }

  const cancelPendingOrderFetch = useCallback(() => {
    if (orderDebounceRef.current !== null) {
      clearTimeout(orderDebounceRef.current);
      orderDebounceRef.current = null;
    }
    if (orderAbortRef.current) {
      orderAbortRef.current.abort();
      orderAbortRef.current = null;
    }
    orderFetchSeqRef.current += 1;
  }, []);

  const runOrderFetch = useCallback(
    async (query: string) => {
      if (!sessionId) return;
      if (orderDebounceRef.current !== null) {
        clearTimeout(orderDebounceRef.current);
        orderDebounceRef.current = null;
      }
      if (orderAbortRef.current) {
        orderAbortRef.current.abort();
      }
      const controller = new AbortController();
      orderAbortRef.current = controller;
      orderFetchSeqRef.current += 1;
      const seq = orderFetchSeqRef.current;

      setOrdersLoading(true);
      setOrdersError(false);

      const qParam =
        searchOrders && query ? `&q=${encodeURIComponent(query)}` : '';

      try {
        const res = await fetch(
          `${BASE_URL}/api/chat/orders?sessionId=${encodeURIComponent(sessionId)}${qParam}`,
          {
            method: 'GET',
            headers: accessToken
              ? { Authorization: `Bearer ${accessToken}` }
              : undefined,
            signal: controller.signal,
          },
        );
        if (seq !== orderFetchSeqRef.current) return;
        if (!res.ok) {
          setOrdersError(true);
          setOrdersLoading(false);
          return;
        }
        const body: ResponseApi<ChatOrderRef[]> = await res.json();
        if (seq !== orderFetchSeqRef.current) return;
        if (!body?.success || !Array.isArray(body.data)) {
          setOrdersError(true);
          setOrdersLoading(false);
          return;
        }
        setOrders(body.data);
        setOrdersLoading(false);
      } catch {
        if (seq !== orderFetchSeqRef.current) return;
        setOrdersError(true);
        setOrdersLoading(false);
      }
    },
    [sessionId, accessToken, searchOrders],
  );

  const cancelPendingProductFetch = useCallback(() => {
    if (productDebounceRef.current !== null) {
      clearTimeout(productDebounceRef.current);
      productDebounceRef.current = null;
    }
    if (productAbortRef.current) {
      productAbortRef.current.abort();
      productAbortRef.current = null;
    }
    pendingProductQueryRef.current = null;
    productFetchSeqRef.current += 1;
  }, []);

  const runProductFetch = useCallback(
    async (query: string) => {
      if (productDebounceRef.current !== null) {
        clearTimeout(productDebounceRef.current);
        productDebounceRef.current = null;
      }
      if (productAbortRef.current) {
        productAbortRef.current.abort();
      }
      const controller = new AbortController();
      productAbortRef.current = controller;
      pendingProductQueryRef.current = { query, token: accessToken };
      productFetchSeqRef.current += 1;
      const seq = productFetchSeqRef.current;

      setProductsLoading(true);
      setProductsError(false);

      try {
        const res = await fetch(
          `${BASE_URL}/api/chat/products?q=${encodeURIComponent(query)}`,
          {
            method: 'GET',
            headers: accessToken
              ? { Authorization: `Bearer ${accessToken}` }
              : undefined,
            signal: controller.signal,
          },
        );
        if (seq !== productFetchSeqRef.current) return;
        if (!res.ok) {
          pendingProductQueryRef.current = null;
          setProductsError(true);
          setProductsLoading(false);
          return;
        }
        const body: ResponseApi<ChatProductRef[]> = await res.json();
        if (seq !== productFetchSeqRef.current) return;
        pendingProductQueryRef.current = null;
        if (!body?.success || !Array.isArray(body.data)) {
          setProductsError(true);
          setProductsLoading(false);
          return;
        }
        productsLoadedRef.current = true;
        setProducts(body.data);
        setProductsLoading(false);
      } catch {
        if (seq !== productFetchSeqRef.current) return;
        pendingProductQueryRef.current = null;
        setProductsError(true);
        setProductsLoading(false);
      }
    },
    [accessToken],
  );

  // Orders fetch: runs on open, session change, or token change.
  useEffect(() => {
    if (!open || !sessionId) {
      cancelPendingOrderFetch();
      setOrders([]);
      setOrdersLoading(false);
      setOrdersError(false);
      return undefined;
    }

    setRestoreFocus(true);
    runOrderFetch(trimmedOrderQueryRef.current);

    return () => {
      cancelPendingOrderFetch();
    };
  }, [open, sessionId, runOrderFetch, cancelPendingOrderFetch]);

  // Reset product state and abort pending fetches on close, session switch, or unmount.
  useEffect(() => {
    if (!open) {
      cancelPendingProductFetch();
      productsLoadedRef.current = false;
    }
    return () => {
      cancelPendingProductFetch();
      productsLoadedRef.current = false;
    };
  }, [open, sessionId, cancelPendingProductFetch]);

  // Fetch products matching the current field text when the Products tab is
  // opened (or when accessToken updates before the first load finishes),
  // without starting a duplicate request if one for the same query and token
  // is already debounced or in flight.
  useEffect(() => {
    if (!open || tab !== 'products') return;
    if (productsLoadedRef.current) return;

    const currentQuery = trimmedQueryRef.current;
    const pending = pendingProductQueryRef.current;
    if (
      pending &&
      pending.query === currentQuery &&
      pending.token === accessToken
    ) {
      return;
    }

    runProductFetch(currentQuery);
  }, [open, tab, accessToken, runProductFetch]);

  // Autofocus search field on Products tab only for fine pointers (avoid iOS/touch keyboard pop).
  useEffect(() => {
    if (!open || tab !== 'products') return;
    const isFinePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: fine)').matches;
    if (isFinePointer) {
      searchInputRef.current?.focus();
    }
  }, [open, tab]);

  const handleOrderQueryChange = (nextQuery: string) => {
    const trimmed = nextQuery.trim();
    trimmedOrderQueryRef.current = trimmed;
    setOrderQuery(nextQuery);
    cancelPendingOrderFetch();
    setOrdersLoading(true);
    setOrdersError(false);

    orderDebounceRef.current = setTimeout(() => {
      orderDebounceRef.current = null;
      runOrderFetch(trimmed);
    }, SEARCH_DEBOUNCE_MS);
  };

  const handleProductQueryChange = (nextQuery: string) => {
    const trimmed = nextQuery.trim();
    trimmedQueryRef.current = trimmed;
    setProductQuery(nextQuery);
    cancelPendingProductFetch();
    pendingProductQueryRef.current = { query: trimmed, token: accessToken };
    setProductsLoading(true);
    setProductsError(false);

    productDebounceRef.current = setTimeout(() => {
      productDebounceRef.current = null;
      runProductFetch(trimmed);
    }, SEARCH_DEBOUNCE_MS);
  };

  const handleSelectOrder = (order: ChatOrderRef) => {
    if (!open) return;
    setRestoreFocus(false);
    onSelectOrder(order);
    onClose();
  };

  const handleSelectProduct = (product: ChatProductRef) => {
    if (!open) return;
    setRestoreFocus(false);
    onSelectProduct(product);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="xs"
      disableRestoreFocus={!restoreFocus}
    >
      <DialogTitle
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
          pr: 1.5,
          py: 1.5,
          borderBottom: `1px solid ${hairline}`,
          color: ink,
          fontSize: '16px',
          fontWeight: 600,
        }}
      >
        <span>{t('chatAttachMention')}</span>
        <IconButton
          aria-label={t('close')}
          onClick={onClose}
          size="small"
          sx={{ color: chatMeta }}
        >
          <X size={18} aria-hidden="true" />
        </IconButton>
      </DialogTitle>

      <Tabs
        value={tab}
        onChange={(_, next: PickerTab) => setTab(next)}
        variant="fullWidth"
        sx={{
          borderBottom: `1px solid ${hairline}`,
          minHeight: 42,
          '& .MuiTab-root': {
            minHeight: 42,
            textTransform: 'none',
            fontWeight: 600,
            fontSize: '14px',
            color: chatMeta,
            '&.Mui-selected': {
              color: navy,
            },
          },
          '& .MuiTabs-indicator': {
            backgroundColor: navy,
          },
        }}
      >
        <Tab value="orders" label={t('chatOrdersTab')} />
        <Tab value="products" label={t('products')} />
      </Tabs>

      <DialogContent
        sx={{
          p: 2,
          height: 'min(60vh, 480px)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {tab === 'orders' && (
          <>
            {searchOrders && (
              <PickerSearchField
                value={orderQuery}
                onChange={handleOrderQueryChange}
                placeholder={t('search')}
              />
            )}

            <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
              {ordersLoading && orders.length === 0 && (
                <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
                  <CircularProgress size={28} sx={{ color: navy }} />
                </Box>
              )}

              {!ordersLoading && ordersError && (
                <Box
                  sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 1.5,
                    py: 3,
                    textAlign: 'center',
                  }}
                >
                  <Typography sx={{ color: chatMeta, fontSize: '14px' }}>
                    {t('chatOrdersLoadFailed')}
                  </Typography>
                  <Button
                    variant="outlined"
                    onClick={() => runOrderFetch(orderQuery.trim())}
                    sx={{
                      textTransform: 'none',
                      borderColor: navy,
                      color: navy,
                      '&:hover': {
                        borderColor: navy,
                        backgroundColor: 'rgba(32, 22, 110, 0.06)',
                      },
                    }}
                  >
                    {t('tryAgain')}
                  </Button>
                </Box>
              )}

              {!ordersLoading && !ordersError && orders.length === 0 && (
                <Typography
                  sx={{
                    color: chatMeta,
                    fontSize: '14px',
                    textAlign: 'center',
                    py: 3,
                  }}
                >
                  {t('noOrdersFound')}
                </Typography>
              )}

              {!ordersError && orders.length > 0 && (
                <Box
                  data-loading={ordersLoading ? 'true' : undefined}
                  sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    opacity: ordersLoading ? 0.5 : 1,
                    transition: 'opacity 150ms ease',
                  }}
                >
                  {orders.map((order) => (
                    <Box
                      key={order.id}
                      component="button"
                      type="button"
                      onClick={() => handleSelectOrder(order)}
                      sx={{
                        display: 'block',
                        width: '100%',
                        minWidth: 0,
                        p: 0,
                        border: 'none',
                        borderRadius: '8px',
                        background: 'transparent',
                        textAlign: 'left',
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                        '&:hover > div': {
                          borderColor: navy,
                          backgroundColor: 'rgba(32, 22, 110, 0.03)',
                        },
                        '&:focus-visible': {
                          outline: `2px solid ${navy}`,
                          outlineOffset: '2px',
                        },
                      }}
                    >
                      <ChatOrderCard order={order} showDate />
                    </Box>
                  ))}
                </Box>
              )}
            </Box>
          </>
        )}

        {tab === 'products' && (
          <>
            <PickerSearchField
              inputRef={searchInputRef}
              value={productQuery}
              onChange={handleProductQueryChange}
              placeholder={t('search')}
            />

            <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
              {productsLoading && products.length === 0 && (
                <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
                  <CircularProgress size={28} sx={{ color: navy }} />
                </Box>
              )}

              {!productsLoading && productsError && (
                <Box
                  sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 1.5,
                    py: 3,
                    textAlign: 'center',
                  }}
                >
                  <Typography sx={{ color: chatMeta, fontSize: '14px' }}>
                    {t('chatProductsLoadFailed')}
                  </Typography>
                  <Button
                    variant="outlined"
                    onClick={() => runProductFetch(productQuery.trim())}
                    sx={{
                      textTransform: 'none',
                      borderColor: navy,
                      color: navy,
                      '&:hover': {
                        borderColor: navy,
                        backgroundColor: 'rgba(32, 22, 110, 0.06)',
                      },
                    }}
                  >
                    {t('tryAgain')}
                  </Button>
                </Box>
              )}

              {!productsLoading && !productsError && products.length === 0 && (
                <Typography
                  sx={{
                    color: chatMeta,
                    fontSize: '14px',
                    textAlign: 'center',
                    py: 3,
                  }}
                >
                  {t('noProductsFound')}
                </Typography>
              )}

              {!productsError && products.length > 0 && (
                <Box
                  data-loading={productsLoading ? 'true' : undefined}
                  sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    opacity: productsLoading ? 0.5 : 1,
                    transition: 'opacity 150ms ease',
                  }}
                >
                  {products.map((product) => (
                    <Box
                      key={product.id}
                      component="button"
                      type="button"
                      onClick={() => handleSelectProduct(product)}
                      sx={{
                        display: 'block',
                        width: '100%',
                        minWidth: 0,
                        p: 0,
                        border: 'none',
                        borderRadius: '8px',
                        background: 'transparent',
                        textAlign: 'left',
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                        '&:hover > div': {
                          borderColor: navy,
                          backgroundColor: 'rgba(32, 22, 110, 0.03)',
                        },
                        '&:focus-visible': {
                          outline: `2px solid ${navy}`,
                          outlineOffset: '2px',
                        },
                      }}
                    >
                      <ChatProductCard product={product} />
                    </Box>
                  ))}
                </Box>
              )}
            </Box>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default ChatMentionPicker;
