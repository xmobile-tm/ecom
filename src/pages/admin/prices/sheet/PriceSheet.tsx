/* eslint-disable no-continue, no-restricted-syntax */
import { rateForPrice } from '@/lib/dollarRates';
import { isStaffGrade } from '@/lib/roles';
import { AUTH_REFRESH_COOKIE_NAME } from '@/pages/lib/constants';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import type { BrandProps, ResponseApi } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { getCookie } from '@/pages/lib/utils';
import { flattenCategories } from '@/pages/product/components/categoryOptions';
import {
  fill,
  fontClassName,
  hairline,
  muted,
  navy,
  onlineGreen,
} from '@/styles/theme';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  Snackbar,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import type { User } from '@prisma/client';
import { useTranslations } from 'next-intl';
import dynamic, { type DynamicOptionsLoadingProps } from 'next/dynamic';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import {
  Component,
  createContext,
  Fragment,
  type MutableRefObject,
  type ReactNode,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import AddRateDialog from './AddRateDialog';
import { isUnauthorizedResponse } from './authResponse';
import AttentionDialog from './AttentionDialog';
import { cookieUserId } from './cookieUser';
import type { ExportActions } from './DownloadPanel';
import EditRateDialog from './EditRateDialog';
import { applyPatch, reviewReasons, type ReviewReason } from './edits';
import FindBar from './FindBar';
import { formatSavedTime } from './formatSavedTime';
import {
  cellText,
  toChange,
  visibleColumns,
  type SheetColumnId,
} from './gridModel';
import { keepOfflineCopy } from './offlineCopy';
import PickMenu, { type PickAnchor } from './PickMenu';
import ReviewDialog from './ReviewDialog';
import {
  buildRows,
  findCells,
  queryRegExp,
  replaceText,
  type RowFilter,
  type SheetRow,
} from './rows';
import SheetGrid, { type SheetGridHandle } from './SheetGrid';
import SheetNotice from './SheetNotice';
import SheetSidebar, {
  DownloadErrorBoundary,
  DownloadPanel,
  type SidebarTab,
} from './SheetSidebar';
import SheetToolbar from './SheetToolbar';
import {
  clearSheetData,
  readOwner,
  saveDownloadSnapshot,
  writeOwner,
} from './store';
import type { CellChange, SheetEdits, SheetRate } from './types';
import type { UploadDialogProps } from './UploadDialog';
import {
  resolveOfflineUserId,
  type SessionDownloadData,
} from './useDownloadData';
import { useHiddenColumns } from './useHiddenColumns';
import { useSheetSession } from './useSheetSession';
import { useUnsentPrices } from './useUnsentPrices';

export { formatSavedTime };

const EMPTY_FILTER: RowFilter = {
  text: '',
  categoryId: '',
  only: '',
  rateId: null,
};

const EMPTY_EDITS: SheetEdits = {};

const FIND_COL_IDS: readonly SheetColumnId[] = [
  'name',
  'tmt',
  'usd',
  'display',
  'sale',
];

interface SnackState {
  text: string;
  severity: 'success' | 'error' | 'info' | 'warning';
}

interface PickState {
  field: 'rate' | 'category';
  ids: string[];
  anchor: PickAnchor;
}

interface SelectionInfo {
  ids: string[];
  count: number;
  sum: number | null;
}

function formatSum(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  const sign = rounded < 0 ? '-' : '';
  const absStr = String(Math.abs(rounded));
  const dot = absStr.indexOf('.');
  const intPart = dot === -1 ? absStr : absStr.slice(0, dot);
  const fracPart = dot === -1 ? '' : absStr.slice(dot);
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${grouped}${fracPart}`;
}

interface UploadChunkContextValue {
  open: boolean;
  onDismiss: () => void;
  retryRef: MutableRefObject<(() => void) | null>;
}

const UploadChunkContext = createContext<UploadChunkContextValue | null>(null);

function UploadChunkFallback({ error, retry }: DynamicOptionsLoadingProps) {
  const t = useTranslations();
  const ctx = useContext(UploadChunkContext);

  useEffect(() => {
    if (ctx == null) return undefined;
    ctx.retryRef.current = error != null && retry != null ? retry : null;
    return () => {
      ctx.retryRef.current = null;
    };
  }, [ctx, error, retry]);

  if (!error || !ctx?.open) return null;

  return (
    <Snackbar
      open
      anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      onClose={ctx.onDismiss}
    >
      <Alert
        severity="error"
        variant="filled"
        onClose={ctx.onDismiss}
        sx={{ fontSize: 15, fontWeight: 600 }}
        action={
          retry != null ? (
            <Button
              color="inherit"
              size="small"
              onClick={retry}
              sx={{ textTransform: 'none', fontSize: 15, fontWeight: 600 }}
            >
              {t('priceSheetTryAgain')}
            </Button>
          ) : undefined
        }
      >
        {t('priceSheetNeedsInternet')}
      </Alert>
    </Snackbar>
  );
}

const UploadDialog = dynamic<UploadDialogProps>(
  () => import('./UploadDialog'),
  {
    ssr: false,
    loading: UploadChunkFallback,
  },
);

interface UploadErrorBoundaryProps {
  open: boolean;
  onClose: () => void;
  title: string;
  message: string;
  retryLabel: string;
  closeLabel: string;
  children: ReactNode;
}

interface UploadErrorBoundaryState {
  hasError: boolean;
  retryKey: number;
}

class UploadErrorBoundary extends Component<
  UploadErrorBoundaryProps,
  UploadErrorBoundaryState
> {
  constructor(props: UploadErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, retryKey: 0 };
  }

  static getDerivedStateFromError(): Partial<UploadErrorBoundaryState> {
    return { hasError: true };
  }

  handleRetry = () => {
    this.setState((prev) => ({
      hasError: false,
      retryKey: prev.retryKey + 1,
    }));
  };

  render() {
    const { hasError, retryKey } = this.state;
    const { open, onClose, title, message, retryLabel, closeLabel, children } =
      this.props;

    if (hasError) {
      return (
        <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
          <DialogTitle sx={{ fontSize: 18, fontWeight: 600 }}>
            {title}
          </DialogTitle>
          <DialogContent>
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ fontSize: 15, fontWeight: 600 }}
            >
              {message}
            </Typography>
          </DialogContent>
          <DialogActions>
            <Button
              onClick={this.handleRetry}
              sx={{ textTransform: 'none', fontSize: 15, fontWeight: 600 }}
            >
              {retryLabel}
            </Button>
            <Button
              onClick={onClose}
              sx={{ textTransform: 'none', fontSize: 15, fontWeight: 600 }}
            >
              {closeLabel}
            </Button>
          </DialogActions>
        </Dialog>
      );
    }

    return <Fragment key={retryKey}>{children}</Fragment>;
  }
}

function PhoneSheet() {
  const t = useTranslations();
  const router = useRouter();
  const {
    user,
    setUser,
    accessToken,
    setAccessToken,
    isLoading: userLoading,
  } = useUserContext();
  const unsent = useUnsentPrices(true);
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const [version, setVersion] = useState(0);
  const [downloadReady, setDownloadReady] = useState(false);
  const [sessionInvalid, setSessionInvalid] = useState(false);
  const [sessionCheckDone, setSessionCheckDone] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const exportActionsRef = useRef<ExportActions | null>(null);
  const uploadRetryRef = useRef<(() => void) | null>(null);
  const offlineCopyDoneRef = useRef(false);
  const activeUserIdRef = useRef<string | null>(null);
  const routerRef = useRef(router);
  routerRef.current = router;

  const handleUnauthorized = useCallback(() => {
    activeUserIdRef.current = null;
    setSessionInvalid(true);
    routerRef.current.replace('/user/signin');
  }, []);

  useEffect(() => {
    const update = () => {
      const next = navigator.onLine;
      setOnline(next);
      if (!next) setSessionCheckDone(false);
    };
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  // Keep ownership in sync with useSheetSession: writeOwner only for staff,
  // clear data for non-staff, and redirect when signed out.
  useEffect(() => {
    if (user != null) {
      if (isStaffGrade(user.grade)) {
        activeUserIdRef.current = user.id;
        writeOwner({ id: user.id, grade: user.grade });
      } else {
        setSessionInvalid(true);
        clearSheetData();
        routerRef.current.replace('/');
      }
      return;
    }

    const owner = readOwner();
    const tokenUserId = cookieUserId();
    if (
      owner != null &&
      isStaffGrade(owner.grade) &&
      tokenUserId != null &&
      tokenUserId === owner.id
    ) {
      activeUserIdRef.current = owner.id;
      return;
    }

    if (!userLoading && !getCookie(AUTH_REFRESH_COOKIE_NAME)) {
      setSessionInvalid(true);
      routerRef.current.replace('/user/signin');
    }
  }, [user, userLoading]);

  // Detect sign-out or user switch in another tab on focus/visibility.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return undefined;
    }

    const checkSessionCookie = () => {
      if (document.visibilityState === 'hidden') return;
      const activeId = activeUserIdRef.current;
      if (activeId == null) return;

      if (!getCookie(AUTH_REFRESH_COOKIE_NAME)) {
        activeUserIdRef.current = null;
        setSessionInvalid(true);
        routerRef.current.replace('/user/signin');
        return;
      }

      if (cookieUserId() !== activeId) {
        activeUserIdRef.current = null;
        setSessionInvalid(true);
        try {
          window.location.reload();
        } catch {
          // Ignore navigation errors in non-browser test environments.
        }
      }
    };

    window.addEventListener('focus', checkSessionCookie);
    document.addEventListener('visibilitychange', checkSessionCookie);
    return () => {
      window.removeEventListener('focus', checkSessionCookie);
      document.removeEventListener('visibilitychange', checkSessionCookie);
    };
  }, []);

  const needsSessionCheck =
    online &&
    !accessToken &&
    !userLoading &&
    !sessionInvalid &&
    Boolean(getCookie(AUTH_REFRESH_COOKIE_NAME));

  // Recover accessToken and user when a phone opened offline comes back online,
  // or verify the session when loaded online without an access token.
  useEffect(() => {
    if (!needsSessionCheck) {
      return undefined;
    }

    let cancelled = false;
    setSessionCheckDone(false);

    (async () => {
      try {
        const res = await fetch('/api/user', {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
        });
        if (cancelled) return;

        const httpStatus = typeof res.status === 'number' ? res.status : null;
        if (httpStatus === 401) {
          handleUnauthorized();
          return;
        }
        if (httpStatus != null && httpStatus >= 500) {
          return;
        }

        const raw = (await res.json()) as ResponseApi<{
          accessToken: string;
          user: User;
        }>;
        if (cancelled) return;

        if (isUnauthorizedResponse(raw)) {
          handleUnauthorized();
          return;
        }
        if (!raw?.success || !raw.data?.accessToken || !raw.data?.user) {
          return;
        }

        const { accessToken: fetchedToken, user: fetchedUser } = raw.data;
        if (!isStaffGrade(fetchedUser.grade)) {
          activeUserIdRef.current = null;
          setSessionInvalid(true);
          clearSheetData();
          routerRef.current.replace('/');
          return;
        }
        writeOwner({ id: fetchedUser.id, grade: fetchedUser.grade });
        setAccessToken(fetchedToken);
        setUser(fetchedUser);
      } catch {
        // Still unreachable; keep showing the saved copy.
      } finally {
        if (!cancelled) {
          setSessionCheckDone(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [needsSessionCheck, handleUnauthorized, setAccessToken, setUser]);

  // Cache the phone page and DownloadPanel chunk once online data has loaded for staff.
  useEffect(() => {
    if (
      offlineCopyDoneRef.current ||
      !online ||
      !downloadReady ||
      user == null ||
      !isStaffGrade(user.grade)
    ) {
      return;
    }
    offlineCopyDoneRef.current = true;
    import('./DownloadPanel')
      .then(() => keepOfflineCopy())
      .catch(() => {
        offlineCopyDoneRef.current = false;
      });
  }, [online, downloadReady, user]);

  const closeUpload = useCallback(() => setUploadOpen(false), []);
  const uploadChunkContext = useMemo<UploadChunkContextValue>(
    () => ({
      open: uploadOpen,
      onDismiss: closeUpload,
      retryRef: uploadRetryRef,
    }),
    [uploadOpen, closeUpload],
  );

  const buttonSx = { textTransform: 'none', fontSize: 15, fontWeight: 600 };

  if (sessionInvalid || (user != null && !isStaffGrade(user.grade))) {
    return null;
  }

  return (
    <Box
      component="main"
      className={fontClassName.className}
      sx={{
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        p: 2,
        bgcolor: fill,
      }}
    >
      <Head>
        <title>{t('priceSheet')}</title>
      </Head>
      <Typography variant="body1" sx={{ fontSize: 16, fontWeight: 600 }}>
        {t('priceSheetPhone')}
      </Typography>
      <Button
        component={Link}
        href="/admin/prices/update"
        variant="contained"
        sx={{ ...buttonSx, bgcolor: navy, '&:hover': { bgcolor: '#1A1258' } }}
      >
        {t('updatePrices')}
      </Button>
      <Button
        variant="outlined"
        onClick={() => {
          setUploadOpen(true);
          uploadRetryRef.current?.();
        }}
        sx={buttonSx}
      >
        {t('uploadPrices')}
      </Button>
      <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
        <DownloadErrorBoundary
          message={t('priceSheetNeedsInternet')}
          retryLabel={t('priceSheetTryAgain')}
          onError={() => setDownloadReady(false)}
        >
          <DownloadPanel
            unsaved={unsent > 0}
            online={online}
            version={version}
            sessionRejected={sessionInvalid}
            authChecking={needsSessionCheck && !sessionCheckDone}
            onUnauthorized={handleUnauthorized}
            actionsRef={exportActionsRef}
            onReadyChange={setDownloadReady}
          />
        </DownloadErrorBoundary>
      </Paper>
      <UploadChunkContext.Provider value={uploadChunkContext}>
        <UploadErrorBoundary
          open={uploadOpen}
          onClose={closeUpload}
          title={t('uploadPrices')}
          message={t('priceSheetNeedsInternet')}
          retryLabel={t('priceSheetTryAgain')}
          closeLabel={t('close')}
        >
          {uploadOpen && (
            <UploadDialog
              open
              onClose={closeUpload}
              onApplied={() => setVersion((v) => v + 1)}
            />
          )}
        </UploadErrorBoundary>
      </UploadChunkContext.Provider>
    </Box>
  );
}

function DesktopSheet() {
  const t = useTranslations();
  const router = useRouter();
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down('md'), { noSsr: true });
  const locale = router.locale || 'ru';
  const { user, accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();

  const session = useSheetSession();
  const {
    status,
    prices,
    pricesById,
    rates,
    categories,
    edits,
    savedAt,
    modifiedAt,
    dataVersion,
    online,
    saving,
    queuedCount,
    storageFailed,
    needsSignIn,
    canUndo,
    canRedo,
    message,
    clearMessage,
    change,
    undo,
    redo,
    save,
    refresh,
    discardAll,
    discard,
    keepMine,
    keepTheirs,
  } = session;

  const { hidden, toggle: toggleColumn } = useHiddenColumns();
  const columns = useMemo(() => visibleColumns(hidden), [hidden]);

  const gridRef = useRef<SheetGridHandle | null>(null);
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const exportActionsRef = useRef<ExportActions | null>(null);
  const uploadRetryRef = useRef<(() => void) | null>(null);

  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('rates');
  const [downloadReady, setDownloadReady] = useState(false);
  const [addRateOpen, setAddRateOpen] = useState(false);
  const [editingRate, setEditingRate] = useState<SheetRate | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadMounted, setUploadMounted] = useState(false);

  const [filter, setFilter] = useState<RowFilter>(EMPTY_FILTER);
  const deferredText = useDeferredValue(filter.text);

  const [findOpen, setFindOpen] = useState(false);
  const [findReplace, setFindReplace] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findReplacement, setFindReplacement] = useState('');
  const [matchIndex, setMatchIndex] = useState(0);

  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewList, setReviewList] = useState<ReviewReason[]>([]);
  const [attentionOpen, setAttentionOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [pickState, setPickState] = useState<PickState | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [snack, setSnack] = useState<SnackState | null>(null);
  const [selection, setSelection] = useState<SelectionInfo>({
    ids: [],
    count: 0,
    sum: null,
  });

  const routerRef = useRef(router);
  routerRef.current = router;
  const clearMessageRef = useRef(clearMessage);
  clearMessageRef.current = clearMessage;
  const queuedCountRef = useRef(queuedCount);
  queuedCountRef.current = queuedCount;
  const tRef = useRef(t);
  tRef.current = t;
  const userRef = useRef(user);
  userRef.current = user;
  const downloadChunkCachedRef = useRef(false);
  const brandsPreloadedRef = useRef(false);

  // Preload DownloadPanel's chunk and re-run keepOfflineCopy once live data
  // has loaded so the exceljs bundle is cached even if the Download tab was never opened.
  useEffect(() => {
    if (downloadChunkCachedRef.current || !online || dataVersion === 0) {
      return;
    }
    downloadChunkCachedRef.current = true;
    import('./DownloadPanel')
      .then(() => keepOfflineCopy())
      .catch(() => {
        downloadChunkCachedRef.current = false;
      });
  }, [online, dataVersion]);

  // Fetch brands once per desktop page load in the background (without extra
  // /api/prices requests) so brand-mode offline download works even if the
  // Download tab was never opened online.
  useEffect(() => {
    if (
      brandsPreloadedRef.current ||
      !online ||
      needsSignIn ||
      dataVersion === 0 ||
      !accessToken
    ) {
      return;
    }
    const ownerId = resolveOfflineUserId(user);
    if (ownerId == null) return;

    brandsPreloadedRef.current = true;
    const snapshotPrices = prices;
    const snapshotRates = rates;
    const snapshotCategories = categories;
    const snapshotSavedAt = savedAt ?? Date.now();

    Promise.all([
      fetchWithCreds<BrandProps[]>({
        accessToken,
        path: '/api/brand',
        method: 'GET',
      }),
      fetchWithCreds<Record<string, string[]>>({
        accessToken,
        path: '/api/prices/brands',
        method: 'GET',
      }),
    ])
      .then(([brandsRes, brandPricesRes]) => {
        if (resolveOfflineUserId(userRef.current) !== ownerId) return undefined;
        if (
          brandsRes.success &&
          brandsRes.data != null &&
          brandPricesRes.success &&
          brandPricesRes.data != null
        ) {
          const sortedBrands = [...brandsRes.data].sort((a, b) =>
            a.name.localeCompare(b.name),
          );
          return saveDownloadSnapshot(
            ownerId,
            {
              prices: snapshotPrices,
              rates: snapshotRates,
              brands: sortedBrands,
              brandPriceIds: brandPricesRes.data,
              categories: snapshotCategories,
              savedAt: snapshotSavedAt,
            },
            {
              preserveCategories: snapshotCategories.length === 0,
              canWrite: () => resolveOfflineUserId(userRef.current) === ownerId,
            },
          );
        }
        return undefined;
      })
      .catch(() => {
        // Best-effort cache; category-mode download still works without brands.
      });
  }, [
    online,
    needsSignIn,
    dataVersion,
    accessToken,
    user,
    prices,
    rates,
    categories,
    savedAt,
    fetchWithCreds,
  ]);

  const sessionDownloadData = useMemo<SessionDownloadData>(
    () => ({ prices, rates, categories, savedAt, modifiedAt }),
    [prices, rates, categories, savedAt, modifiedAt],
  );

  // Redirect when not signed in or not staff.
  useEffect(() => {
    if (status === 'signedOut') {
      routerRef.current.replace('/user/signin');
    } else if (status === 'denied') {
      routerRef.current.replace('/');
    }
  }, [status]);

  // Translate session messages into Snackbar notices or open AttentionDialog.
  useEffect(() => {
    if (message == null) return;
    const translate = tRef.current;
    if (message.key === 'needsAttention') {
      setAttentionOpen(true);
    } else if (message.key === 'saved') {
      setSnack({
        text: translate('priceSheetSaved', { count: message.count ?? 0 }),
        severity: 'success',
      });
    } else if (message.key === 'saveFailed') {
      setSnack({ text: translate('priceSheetSaveFailed'), severity: 'error' });
    } else if (message.key === 'queued') {
      setSnack({
        text: translate('priceSheetQueued', {
          count: message.count ?? Math.max(1, queuedCountRef.current),
        }),
        severity: 'info',
      });
    } else if (message.key === 'loadFailed') {
      setSnack({ text: translate('fetchPricesError'), severity: 'error' });
    }
    clearMessageRef.current();
  }, [message]);

  const flattenedCategories = useMemo(
    () => flattenCategories(categories, locale),
    [categories, locale],
  );

  const categoryNames = useMemo(
    () => new Map(flattenedCategories.map((c) => [c.id, c.name])),
    [flattenedCategories],
  );

  const labels = useMemo<Record<SheetColumnId, string>>(
    () => ({
      no: 'No',
      name: t('priceColumnName'),
      tmt: 'MANAT',
      usd: 'USD',
      tkm: 'TKM',
      rate: 'Kurs',
      display: t('priceColumnDisplay'),
      sale: t('salePrice'),
      category: t('category'),
      outOfStock: t('outOfStock'),
    }),
    [t],
  );

  const deferredFilter = useMemo<RowFilter>(
    () => ({
      text: deferredText,
      categoryId: filter.categoryId,
      only: filter.only,
      rateId: filter.rateId,
    }),
    [deferredText, filter.categoryId, filter.only, filter.rateId],
  );

  // Only depend on edits when an active filter reads edited values.
  const filterNeedsEdits =
    deferredFilter.only !== '' ||
    deferredFilter.rateId !== null ||
    deferredFilter.text.trim() !== '';
  const editsForRows = filterNeedsEdits ? edits : EMPTY_EDITS;
  const noCategoryTitle = t('noCategory');

  const rows = useMemo(
    () =>
      buildRows(
        prices,
        categories,
        locale,
        deferredFilter,
        editsForRows,
        noCategoryTitle,
        rates,
      ),
    [
      prices,
      categories,
      locale,
      deferredFilter,
      editsForRows,
      noCategoryTitle,
      rates,
    ],
  );

  const unsavedCount = useMemo(() => Object.keys(edits).length, [edits]);
  const hasUnsaved = unsavedCount > 0 || queuedCount > 0 || saving != null;

  const attentionCount = useMemo(
    () => Object.values(edits).filter((edit) => edit.notice != null).length,
    [edits],
  );

  const editsToSend = useMemo<SheetEdits>(() => {
    const next: SheetEdits = {};
    for (const [id, edit] of Object.entries(edits)) {
      if (
        edit.notice === 'conflict' ||
        edit.notice === 'missing' ||
        edit.notice === 'saleInvalid' ||
        edit.notice === 'choiceGone'
      ) {
        continue;
      }
      next[id] = edit;
    }
    return next;
  }, [edits]);

  const editsNeedingReview = useMemo<SheetEdits>(() => {
    const next: SheetEdits = {};
    for (const [id, edit] of Object.entries(editsToSend)) {
      if (!edit.queued) next[id] = edit;
    }
    return next;
  }, [editsToSend]);

  const handleChange = useCallback(
    (changes: CellChange[]) => {
      if (changes.length === 0) return;
      const failed = change(changes);
      if (failed.length > 0) {
        setSnack({
          text: t('priceSheetSkipped', { count: failed.length }),
          severity: 'warning',
        });
      }
    },
    [change, t],
  );

  const handleInvalid = useCallback(
    (raw: string) => {
      setSnack({
        text: t('priceSheetBadValue', { value: raw }),
        severity: 'warning',
      });
    },
    [t],
  );

  const handleSaveRequest = useCallback(() => {
    if (Object.keys(editsToSend).length === 0) {
      if (attentionCount > 0) setAttentionOpen(true);
      return;
    }
    const reasons = reviewReasons(editsNeedingReview, pricesById);
    if (reasons.length > 0) {
      setReviewList(reasons);
      setReviewOpen(true);
      return;
    }
    save();
  }, [editsToSend, editsNeedingReview, pricesById, save, attentionCount]);

  const handleSaveRequestRef = useRef(handleSaveRequest);
  handleSaveRequestRef.current = handleSaveRequest;

  const handleConfirmReview = useCallback(() => {
    setReviewOpen(false);
    save();
  }, [save]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

  const handleToolbarDownload = useCallback(() => {
    if (downloadReady && exportActionsRef.current != null) {
      exportActionsRef.current.download();
    } else {
      setSidebarTab('download');
    }
  }, [downloadReady]);

  const handleToolbarMail = useCallback(() => {
    if (downloadReady && exportActionsRef.current != null) {
      exportActionsRef.current.mail();
    } else {
      setSidebarTab('download');
    }
  }, [downloadReady]);

  const handleCloseUpload = useCallback(() => {
    setUploadOpen(false);
  }, []);

  const handleOpenUpload = useCallback(() => {
    setUploadMounted(true);
    setUploadOpen(true);
    uploadRetryRef.current?.();
  }, []);

  const uploadChunkContext = useMemo<UploadChunkContextValue>(
    () => ({
      open: uploadOpen,
      onDismiss: handleCloseUpload,
      retryRef: uploadRetryRef,
    }),
    [uploadOpen, handleCloseUpload],
  );

  const handleExternalDataChanged = useCallback(() => {
    refresh();
  }, [refresh]);

  const handlePick = useCallback(
    (field: 'rate' | 'category', ids: string[], anchor: PickAnchor) => {
      setPickState({ field, ids, anchor });
    },
    [],
  );

  const handlePickClose = useCallback(() => {
    setPickState(null);
    gridRef.current?.focus();
  }, []);

  const pickCurrent = useMemo<number | string | null | undefined>(() => {
    if (pickState == null || pickState.ids.length === 0) return undefined;
    let shared: number | string | null | undefined;
    for (let i = 0; i < pickState.ids.length; i += 1) {
      const id = pickState.ids[i];
      const price = pricesById.get(id);
      if (price == null) return undefined;
      const row = applyPatch(price, edits[id]);
      const value =
        pickState.field === 'rate'
          ? rateForPrice(row, rates)?.id
          : row.categoryId ?? null;
      if (value === undefined) return undefined;
      if (i === 0) {
        shared = value;
      } else if (value !== shared) {
        return undefined;
      }
    }
    return shared;
  }, [pickState, pricesById, edits, rates]);

  // Close open picker if visible columns change so anchor coordinates stay valid.
  useEffect(() => {
    setPickState(null);
  }, [columns]);

  // Find & Replace across visible searchable columns using un-separated raw numbers.
  const findColIndices = useMemo(
    () =>
      FIND_COL_IDS.map((id) =>
        columns.findIndex((col) => col.id === id),
      ).filter((idx) => idx >= 0),
    [columns],
  );

  const getSearchText = useCallback(
    (row: SheetRow, col: number): string => {
      if (row.kind !== 'price') return '';
      const colDef = columns[col];
      if (colDef == null) return '';
      const price = pricesById.get(row.id);
      if (price == null) return '';
      const patched = applyPatch(price, edits[row.id]);
      const text = cellText(patched, colDef.id, row.no, rates, categoryNames);
      return colDef.money ? text.replace(/,/g, '') : text;
    },
    [columns, pricesById, edits, rates, categoryNames],
  );

  const matches = useMemo(() => {
    if (!findOpen || findQuery === '') return [];
    return findCells(rows, getSearchText, findColIndices, findQuery);
  }, [findOpen, findQuery, rows, getSearchText, findColIndices]);

  const activeMatchIndex =
    matches.length === 0 ? 0 : Math.min(matchIndex, matches.length - 1);

  const handleFindQueryChange = useCallback(
    (nextQuery: string) => {
      setFindQuery(nextQuery);
      setMatchIndex(0);
      if (nextQuery !== '') {
        const nextMatches = findCells(
          rows,
          getSearchText,
          findColIndices,
          nextQuery,
        );
        if (nextMatches.length > 0) {
          gridRef.current?.reveal(nextMatches[0].row, nextMatches[0].col);
        }
      }
    },
    [rows, getSearchText, findColIndices],
  );

  const handleFindNext = useCallback(() => {
    if (matches.length === 0) return;
    const next = (activeMatchIndex + 1) % matches.length;
    setMatchIndex(next);
    gridRef.current?.reveal(matches[next].row, matches[next].col);
  }, [matches, activeMatchIndex]);

  const handleFindPrev = useCallback(() => {
    if (matches.length === 0) return;
    const prev = (activeMatchIndex - 1 + matches.length) % matches.length;
    setMatchIndex(prev);
    gridRef.current?.reveal(matches[prev].row, matches[prev].col);
  }, [matches, activeMatchIndex]);

  const handleReplaceOne = useCallback(() => {
    if (matches.length === 0 || findQuery === '') return;
    const target = matches[activeMatchIndex];
    const row = rows[target.row];
    const colDef = columns[target.col];
    if (row == null || row.kind !== 'price' || colDef == null) return;

    const currentText = getSearchText(row, target.col);
    const nextText = replaceText(currentText, findQuery, findReplacement);
    if (nextText === currentText) {
      handleFindNext();
      return;
    }

    const nextChange = toChange(
      row.id,
      colDef.id,
      nextText,
      rates,
      categoryNames,
    );
    if (nextChange === 'invalid' || nextChange === null) {
      handleInvalid(nextText);
      return;
    }
    handleChange([nextChange]);
    if (queryRegExp(findQuery).test(nextText)) {
      handleFindNext();
    }
  }, [
    matches,
    activeMatchIndex,
    findQuery,
    findReplacement,
    rows,
    columns,
    getSearchText,
    rates,
    categoryNames,
    handleFindNext,
    handleInvalid,
    handleChange,
  ]);

  const handleReplaceAll = useCallback(() => {
    if (matches.length === 0 || findQuery === '') return;
    const changes: CellChange[] = [];
    let skipped = 0;

    for (let i = 0; i < matches.length; i += 1) {
      const target = matches[i];
      const row = rows[target.row];
      const colDef = columns[target.col];
      if (row == null || row.kind !== 'price' || colDef == null) continue;

      const currentText = getSearchText(row, target.col);
      const nextText = replaceText(currentText, findQuery, findReplacement);
      if (nextText === currentText) continue;

      const nextChange = toChange(
        row.id,
        colDef.id,
        nextText,
        rates,
        categoryNames,
      );
      if (nextChange === 'invalid' || nextChange === null) {
        skipped += 1;
      } else {
        changes.push(nextChange);
      }
    }

    // Manat and shown price follow from USD (and shown price from manat), so a
    // replacement in a derived column must not overwrite its source.
    const replaced = new Set(changes.map((c) => `${c.id}:${c.field}`));
    const sourced = changes.filter((c) => {
      if (c.field === 'tmt') return !replaced.has(`${c.id}:usd`);
      if (c.field === 'display') {
        return !replaced.has(`${c.id}:usd`) && !replaced.has(`${c.id}:tmt`);
      }
      return true;
    });

    const failed = sourced.length > 0 ? change(sourced) : [];
    const totalSkipped = skipped + failed.length;
    if (totalSkipped > 0) {
      setSnack({
        text: t('priceSheetSkipped', { count: totalSkipped }),
        severity: 'warning',
      });
    }
  }, [
    matches,
    findQuery,
    findReplacement,
    rows,
    columns,
    getSearchText,
    rates,
    categoryNames,
    change,
    t,
  ]);

  const handleCloseFind = useCallback(() => {
    setFindOpen(false);
    gridRef.current?.focus();
  }, []);

  const handleCloseAttention = useCallback(() => {
    setAttentionOpen(false);
  }, []);

  const handleSelectionChange = useCallback((next: SelectionInfo) => {
    setSelection((prev) => {
      if (
        prev.count === next.count &&
        prev.sum === next.sum &&
        prev.ids.length === next.ids.length &&
        prev.ids.every((id, i) => id === next.ids[i])
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const anyDialogOpen =
    reviewOpen ||
    attentionOpen ||
    discardOpen ||
    addRateOpen ||
    editingRate != null ||
    uploadOpen ||
    pickState != null;

  // Window keyboard shortcuts using event.code for layout independence.
  useEffect(() => {
    if (status !== 'ready' || isPhone) return undefined;

    const onKeyDown = (event: KeyboardEvent) => {
      if (anyDialogOpen) return;

      const mod = (event.ctrlKey || event.metaKey) && !event.altKey;
      const active = document.activeElement;
      const isTextInput =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        (active instanceof HTMLElement && active.isContentEditable);
      const isGridEditor =
        isTextInput &&
        gridContainerRef.current != null &&
        gridContainerRef.current.contains(active);

      if (mod && event.code === 'KeyS') {
        event.preventDefault();
        if (isGridEditor && active instanceof HTMLElement) {
          active.blur();
          window.setTimeout(() => {
            handleSaveRequestRef.current();
          }, 0);
        } else {
          handleSaveRequestRef.current();
        }
        return;
      }

      // The grid keeps its closed cell editor in place, hidden; only an open
      // one has text of its own to undo.
      const isTyping =
        isTextInput && !(isGridEditor && active.style.opacity === '0');

      if (mod && event.code === 'KeyZ' && !event.shiftKey) {
        if (isTyping) return;
        event.preventDefault();
        undo();
        return;
      }

      if (
        mod &&
        (event.code === 'KeyY' || (event.code === 'KeyZ' && event.shiftKey))
      ) {
        if (isTyping) return;
        event.preventDefault();
        redo();
        return;
      }

      if (mod && event.code === 'KeyF') {
        event.preventDefault();
        setFindReplace(false);
        setFindOpen(true);
        return;
      }

      if (mod && event.code === 'KeyH') {
        event.preventDefault();
        setFindReplace(true);
        setFindOpen(true);
        return;
      }

      if ((event.code === 'Escape' || event.key === 'Escape') && findOpen) {
        event.preventDefault();
        handleCloseFind();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [status, isPhone, anyDialogOpen, findOpen, undo, redo, handleCloseFind]);

  if (isPhone) return <PhoneSheet />;

  if (status === 'loading' || status === 'signedOut' || status === 'denied') {
    return (
      <Box
        component="main"
        className={fontClassName.className}
        sx={{
          height: '100dvh',
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          bgcolor: fill,
        }}
      >
        <Head>
          <title>{t('priceSheet')}</title>
        </Head>
        <CircularProgress />
      </Box>
    );
  }

  if (status === 'busy' || status === 'empty') {
    return (
      <Box
        component="main"
        className={fontClassName.className}
        sx={{
          height: '100dvh',
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          p: 3,
          bgcolor: fill,
        }}
      >
        <Head>
          <title>{t('priceSheet')}</title>
        </Head>
        <Paper
          variant="outlined"
          sx={{
            p: 3,
            maxWidth: 420,
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          <Typography variant="body1" fontWeight={600} sx={{ fontSize: 16 }}>
            {status === 'busy'
              ? t('priceSheetBusy')
              : t('priceSheetEmptyOffline')}
          </Typography>
          <Button
            variant="contained"
            onClick={() => {
              if (status === 'busy') {
                window.location.reload();
              } else {
                handleRefresh();
              }
            }}
            sx={{
              textTransform: 'none',
              fontSize: 15,
              fontWeight: 600,
              bgcolor: navy,
              '&:hover': { bgcolor: '#1A1258' },
            }}
          >
            {t('priceSheetTryAgain')}
          </Button>
        </Paper>
      </Box>
    );
  }

  return (
    <Box
      className={fontClassName.className}
      sx={{
        height: '100dvh',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: '#fff',
      }}
    >
      <Head>
        <title>{t('priceSheet')}</title>
      </Head>

      <SheetToolbar
        filter={filter}
        onFilterChange={setFilter}
        onClearFilters={() => setFilter(EMPTY_FILTER)}
        categories={flattenedCategories}
        rates={rates}
        unsavedCount={unsavedCount}
        canUndo={canUndo}
        canRedo={canRedo}
        online={online}
        saving={saving}
        refreshing={refreshing}
        discardOpen={discardOpen}
        onDiscardOpenChange={setDiscardOpen}
        onUndo={undo}
        onRedo={redo}
        onSave={handleSaveRequest}
        onDiscardAll={discardAll}
        onRefresh={() => {
          handleRefresh();
        }}
        onOpenFind={() => {
          setFindReplace(false);
          setFindOpen(true);
        }}
        uploadDisabled={hasUnsaved || !online}
        onMail={handleToolbarMail}
        onDownload={handleToolbarDownload}
        onOpenUpload={handleOpenUpload}
      />

      <SheetNotice
        online={online}
        needsSignIn={needsSignIn}
        storageFailed={storageFailed}
        attentionCount={attentionCount}
        onOpenAttention={() => setAttentionOpen(true)}
      />

      {/* Main area: grid + narrow read-only rates panel */}
      <Box
        component="main"
        sx={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          overflow: 'hidden',
        }}
      >
        <Box
          ref={gridContainerRef}
          sx={{
            flex: 1,
            minWidth: 0,
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          <SheetGrid
            ref={gridRef}
            columns={columns}
            rows={rows}
            pricesById={pricesById}
            edits={edits}
            rates={rates}
            categoryNames={categoryNames}
            labels={labels}
            highlight={matches}
            onChange={handleChange}
            onInvalid={handleInvalid}
            onPick={handlePick}
            onSelectionChange={handleSelectionChange}
          />

          <FindBar
            open={findOpen}
            showReplace={findReplace}
            query={findQuery}
            onQueryChange={handleFindQueryChange}
            replacement={findReplacement}
            onReplacementChange={setFindReplacement}
            matchIndex={activeMatchIndex}
            matchCount={matches.length}
            onNext={handleFindNext}
            onPrev={handleFindPrev}
            onReplace={handleReplaceOne}
            onReplaceAll={handleReplaceAll}
            onClose={handleCloseFind}
          />
        </Box>

        <SheetSidebar
          tab={sidebarTab}
          onTabChange={setSidebarTab}
          rates={rates}
          labels={labels}
          hidden={hidden}
          onToggleColumn={toggleColumn}
          online={online}
          needsSignIn={needsSignIn}
          unsaved={hasUnsaved}
          version={dataVersion}
          edits={edits}
          sessionData={sessionDownloadData}
          exportActionsRef={exportActionsRef}
          onDownloadReadyChange={setDownloadReady}
          onAddRate={() => setAddRateOpen(true)}
          onEditRate={setEditingRate}
        />
      </Box>

      {/* Bottom status bar */}
      <Box
        component="footer"
        sx={{
          height: 36,
          flexShrink: 0,
          borderTop: `1px solid ${hairline}`,
          bgcolor: fill,
          px: 1.5,
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          fontSize: 15,
          fontWeight: 600,
          color: muted,
          overflow: 'hidden',
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <Box
            component="span"
            sx={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              bgcolor: online ? onlineGreen : 'warning.main',
              display: 'inline-block',
            }}
          />
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ fontSize: 15, fontWeight: 600 }}
          >
            {online ? t('chatOnline') : t('chatOffline')}
          </Typography>
        </Box>

        {savedAt != null && (
          <Typography
            variant="caption"
            color="text.secondary"
            noWrap
            sx={{ fontSize: 15, fontWeight: 600 }}
          >
            {t('priceSheetUpdatedAt', { time: formatSavedTime(savedAt) })}
          </Typography>
        )}

        {unsavedCount > 0 && (
          <Typography
            variant="caption"
            fontWeight={600}
            color="text.primary"
            noWrap
            sx={{ fontSize: 15 }}
          >
            {t('priceSheetUnsaved', { count: unsavedCount })}
          </Typography>
        )}

        {queuedCount > 0 && (
          <Typography
            variant="caption"
            color="warning.dark"
            noWrap
            sx={{ fontSize: 15, fontWeight: 600 }}
          >
            {t('priceSheetQueued', { count: queuedCount })}
          </Typography>
        )}

        {saving != null && (
          <Typography
            variant="caption"
            color={navy}
            fontWeight={600}
            noWrap
            sx={{ fontSize: 15 }}
          >
            {t('priceSheetSaving', { done: saving.done, total: saving.total })}
          </Typography>
        )}

        <Box
          sx={{
            ml: 'auto',
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {selection.count > 0 && (
            <Typography
              variant="caption"
              color="text.secondary"
              noWrap
              sx={{ fontSize: 15, fontWeight: 600 }}
            >
              {t('priceSheetSelected', { count: selection.count })}
            </Typography>
          )}
          {selection.sum != null && (
            <Typography
              variant="caption"
              color="text.primary"
              fontWeight={600}
              noWrap
              sx={{ fontSize: 15 }}
            >
              {t('priceSheetSum', { sum: formatSum(selection.sum) })}
            </Typography>
          )}
        </Box>
      </Box>

      {/* Static dialogs so they are always present in the offline bundle */}
      <ReviewDialog
        open={reviewOpen}
        reasons={reviewList}
        pricesById={pricesById}
        edits={edits}
        onCancel={() => setReviewOpen(false)}
        onConfirm={handleConfirmReview}
      />

      <AttentionDialog
        open={attentionOpen}
        edits={edits}
        pricesById={pricesById}
        rates={rates}
        categoryNames={categoryNames}
        onKeepMine={keepMine}
        onKeepTheirs={keepTheirs}
        onDiscard={discard}
        onClose={handleCloseAttention}
      />

      <PickMenu
        open={pickState != null}
        field={pickState?.field ?? null}
        ids={pickState?.ids ?? []}
        current={pickCurrent}
        anchor={pickState?.anchor ?? null}
        rates={rates}
        categories={flattenedCategories}
        onSelect={handleChange}
        onClose={handlePickClose}
      />

      <AddRateDialog
        open={addRateOpen}
        onClose={() => setAddRateOpen(false)}
        onAdded={handleExternalDataChanged}
      />

      <EditRateDialog
        rate={editingRate}
        prices={prices}
        onClose={() => setEditingRate(null)}
        onSaved={handleExternalDataChanged}
      />

      {uploadMounted && (
        <UploadChunkContext.Provider value={uploadChunkContext}>
          <UploadErrorBoundary
            open={uploadOpen}
            onClose={handleCloseUpload}
            title={t('uploadPrices')}
            message={t('priceSheetNeedsInternet')}
            retryLabel={t('priceSheetTryAgain')}
            closeLabel={t('close')}
          >
            <UploadDialog
              open={uploadOpen}
              onClose={handleCloseUpload}
              onApplied={handleExternalDataChanged}
            />
          </UploadErrorBoundary>
        </UploadChunkContext.Provider>
      )}

      <Snackbar
        open={snack != null}
        autoHideDuration={4000}
        onClose={() => setSnack(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        {snack != null ? (
          <Alert
            severity={snack.severity}
            onClose={() => setSnack(null)}
            variant="filled"
            sx={{ width: '100%', fontSize: 15, fontWeight: 600 }}
          >
            {snack.text}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}

export default function PriceSheet() {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down('md'), { noSsr: true });
  // A phone never loads the sheet session. Once a wide window has loaded it,
  // narrowing the window keeps it.
  const wideRef = useRef(false);
  if (!isPhone) wideRef.current = true;
  return wideRef.current ? <DesktopSheet /> : <PhoneSheet />;
}
