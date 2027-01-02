import { isStaffGrade } from '@/lib/roles';
import type { PriceListRate } from '@/pages/admin/prices/priceList/lib';
import { usePriceListData } from '@/pages/admin/prices/priceList/usePriceListData';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { AUTH_REFRESH_COOKIE_NAME } from '@/pages/lib/constants';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import type { BrandProps, ExtendedCategory } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { getCookie } from '@/pages/lib/utils';
import type { Prices } from '@prisma/client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isObjectResponse, isUnauthorizedResponse } from './authResponse';
import { applyPatch } from './edits';
import {
  loadDownloadSnapshot,
  loadStoredEdits,
  readOwner,
  saveDownloadSnapshot,
  type DownloadSnapshot,
} from './store';
import type { SheetEdits, SheetPrice, SheetRate } from './types';
import { cookieUserId } from './cookieUser';

export interface SessionDownloadData {
  prices: SheetPrice[];
  rates: SheetRate[];
  categories: ExtendedCategory[];
  savedAt: number | null;
  modifiedAt?: number | null;
}

export interface UseDownloadDataOptions {
  online: boolean;
  version: number;
  edits?: SheetEdits;
  sessionData?: SessionDownloadData;
  sessionRejected?: boolean;
  authChecking?: boolean;
  onUnauthorized?: () => void;
  onError: (messageKey: string) => void;
}

export interface DownloadDataResult {
  allPrices: Prices[];
  rates: PriceListRate[];
  brands: BrandProps[];
  brandPriceIds: Record<string, string[]>;
  categories: ExtendedCategory[];
  loading: boolean;
  failed: boolean;
  usingSaved: boolean;
  savedAt: number | null;
  needsInternet: boolean;
  sessionRejected: boolean;
  showTryAgain: boolean;
  retry: () => void;
  verifyOwner: () => boolean;
}

interface SavedState {
  ownerId: string | null;
  snapshot: DownloadSnapshot | null;
  edits: SheetEdits;
  loaded: boolean;
}

const EMPTY_PRICES: Prices[] = [];
const EMPTY_RATES: PriceListRate[] = [];
const EMPTY_BRANDS: BrandProps[] = [];
const EMPTY_BRAND_PRICE_IDS: Record<string, string[]> = {};
const EMPTY_CATEGORIES: ExtendedCategory[] = [];
const EMPTY_EDITS: SheetEdits = {};

function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

export function resolveOfflineUserId(
  user: { id: string; grade: string } | null | undefined,
): string | null {
  if (!getCookie(AUTH_REFRESH_COOKIE_NAME)) return null;
  const tokenUserId = cookieUserId();
  if (!tokenUserId) return null;

  if (user != null) {
    return isStaffGrade(user.grade) && tokenUserId === user.id ? user.id : null;
  }

  const owner = readOwner();
  return owner != null && isStaffGrade(owner.grade) && tokenUserId === owner.id
    ? owner.id
    : null;
}

export function useDownloadData({
  online,
  version,
  edits,
  sessionData,
  sessionRejected = false,
  authChecking = false,
  onUnauthorized,
  onError,
}: UseDownloadDataOptions): DownloadDataResult {
  const categoryContext = useCategoryContext();
  const contextCategories = categoryContext?.categories ?? EMPTY_CATEGORIES;
  const setCategories = categoryContext?.setCategories;
  const userContext = useUserContext();
  const user = userContext?.user;
  const accessToken = userContext?.accessToken;
  const userLoading = userContext?.isLoading ?? false;
  const fetchWithCreds = useFetchWithCreds();

  const [browserOnline, setBrowserOnline] = useState(isBrowserOnline);
  const [sessionCheckTick, setSessionCheckTick] = useState(0);
  const [probeOutcome, setProbeOutcome] = useState<
    'connectionFailed' | 'serverError' | null
  >(null);
  const [rejectedToken, setRejectedToken] = useState<string | null>(null);
  const [savedState, setSavedState] = useState<SavedState>({
    ownerId: null,
    snapshot: null,
    edits: EMPTY_EDITS,
    loaded: false,
  });

  const loadErrorsRef = useRef<Set<string>>(new Set());
  const errorsFlushedRef = useRef(true);
  const verifiedOwnerRef = useRef<string | null>(null);
  const fetchWithCredsRef = useRef(fetchWithCreds);
  fetchWithCredsRef.current = fetchWithCreds;
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;
  const lastSavedRef = useRef<{
    userId: string;
    prices: Prices[];
    rates: PriceListRate[];
    brands: BrandProps[];
    brandPriceIds: Record<string, string[]>;
    categories: ExtendedCategory[];
    brandsFailed: boolean;
  } | null>(null);

  const resolvedUserId = useMemo(
    () => resolveOfflineUserId(user),
    // sessionCheckTick forces re-checking the refresh cookie on focus/visibility.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, sessionCheckTick],
  );

  if (resolvedUserId != null) {
    verifiedOwnerRef.current = resolvedUserId;
  }

  const probeUnauthorized =
    rejectedToken !== null && (!accessToken || accessToken === rejectedToken);

  const sessionLost =
    sessionRejected ||
    probeUnauthorized ||
    (verifiedOwnerRef.current != null && resolvedUserId == null) ||
    (user != null && !isStaffGrade(user.grade));

  const isOffline = !online || !browserOnline;
  const hasDesktopSession = sessionData != null;

  const liveRef = useRef({
    isOffline,
    sessionLost,
    liveLoading: false,
    liveFailed: false,
    usingSaved: false,
    hasDesktopSession,
    user,
    accessToken,
    onError,
    retry: () => {},
  });

  const handleDataError = useCallback((messageKey: string) => {
    loadErrorsRef.current.add(messageKey);
    errorsFlushedRef.current = false;
    const current = liveRef.current;
    if (
      current.isOffline ||
      !isBrowserOnline() ||
      current.usingSaved ||
      current.sessionLost
    ) {
      return;
    }
    if (!current.liveLoading) {
      errorsFlushedRef.current = true;
      current.onError(messageKey);
    }
  }, []);

  const {
    allPrices: livePrices,
    rates: liveRates,
    brands: liveBrands,
    brandPriceIds: liveBrandPriceIds,
    loading: liveLoading = false,
    failed: liveFailed = false,
    retry: rawRetry,
  } = usePriceListData(handleDataError, version);

  const retry = useCallback(() => {
    loadErrorsRef.current.clear();
    errorsFlushedRef.current = true;
    rawRetry();
  }, [rawRetry]);

  // Reset per-load error tracking whenever a new live fetch starts.
  const prevLoadingRef = useRef(liveLoading);
  useEffect(() => {
    if (!prevLoadingRef.current && liveLoading) {
      loadErrorsRef.current.clear();
      errorsFlushedRef.current = true;
    }
    prevLoadingRef.current = liveLoading;
  }, [liveLoading]);

  useEffect(() => {
    loadErrorsRef.current.clear();
    errorsFlushedRef.current = true;
  }, [version, accessToken]);

  // Track browser online/offline state and re-check session cookie on focus.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return undefined;
    }
    const onOnline = () => {
      const current = liveRef.current;
      // Only retry directly here if isOffline was already false (so the
      // offline->online transition effect below will not fire a duplicate retry).
      if (
        !current.isOffline &&
        !current.hasDesktopSession &&
        !current.sessionLost &&
        current.liveFailed &&
        current.accessToken
      ) {
        current.retry();
      }
      setBrowserOnline(true);
      setSessionCheckTick((n) => n + 1);
    };
    const onOffline = () => setBrowserOnline(false);
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'hidden') return;
      setSessionCheckTick((n) => n + 1);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, []);

  // Retry live data when returning online on phones/standalone (desktop's
  // useSheetSession refreshes and bumps version on reconnect instead).
  const prevOfflineRef = useRef(isOffline);
  const prevVersionRef = useRef(version);
  useEffect(() => {
    const returnedOnline = prevOfflineRef.current && !isOffline;
    const versionUnchanged = prevVersionRef.current === version;
    prevOfflineRef.current = isOffline;
    prevVersionRef.current = version;

    if (
      returnedOnline &&
      versionUnchanged &&
      !hasDesktopSession &&
      !sessionLost &&
      accessToken
    ) {
      retry();
    }
  }, [isOffline, version, hasDesktopSession, sessionLost, accessToken, retry]);

  // Load saved download snapshot (and stored edits when not provided via prop)
  // for the verified owner, clearing immediately on sign-out or user switch.
  const needsStoredEdits = edits === undefined;
  useEffect(() => {
    if (resolvedUserId == null) {
      lastSavedRef.current = null;
      setSavedState({
        ownerId: null,
        snapshot: null,
        edits: EMPTY_EDITS,
        loaded: true,
      });
      return undefined;
    }

    let cancelled = false;
    setSavedState((prev) =>
      prev.ownerId === resolvedUserId
        ? prev
        : {
            ownerId: resolvedUserId,
            snapshot: null,
            edits: EMPTY_EDITS,
            loaded: false,
          },
    );

    Promise.all([
      loadDownloadSnapshot(resolvedUserId),
      needsStoredEdits
        ? loadStoredEdits(resolvedUserId)
        : Promise.resolve(EMPTY_EDITS),
    ])
      .then(([snapshot, storedEdits]) => {
        if (cancelled) return;
        setSavedState({
          ownerId: resolvedUserId,
          snapshot,
          edits: storedEdits,
          loaded: true,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setSavedState({
          ownerId: resolvedUserId,
          snapshot: null,
          edits: EMPTY_EDITS,
          loaded: true,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [resolvedUserId, needsStoredEdits, isOffline]);

  const idbSnapshot =
    savedState.ownerId === resolvedUserId ? savedState.snapshot : null;
  const savedLoaded =
    resolvedUserId == null ||
    (savedState.ownerId === resolvedUserId && savedState.loaded);
  const storedEdits =
    savedState.ownerId === resolvedUserId ? savedState.edits : EMPTY_EDITS;

  // On desktop, prefer live session data when it is at least as fresh as the
  // stored snapshot, taking brands/brandPriceIds from the download snapshot.
  const effectiveSaved = useMemo<DownloadSnapshot | null>(() => {
    if (resolvedUserId == null) return null;
    const hasIdb =
      idbSnapshot != null &&
      idbSnapshot.prices.length > 0 &&
      idbSnapshot.rates.length > 0;
    const hasSession =
      sessionData != null &&
      sessionData.prices.length > 0 &&
      sessionData.rates.length > 0;

    if (hasSession) {
      const sessionFreshness =
        sessionData.modifiedAt ?? sessionData.savedAt ?? 0;
      if (!hasIdb || sessionFreshness >= idbSnapshot.savedAt) {
        return {
          prices: sessionData.prices,
          rates: sessionData.rates,
          categories:
            sessionData.categories.length > 0
              ? sessionData.categories
              : idbSnapshot?.categories ?? EMPTY_CATEGORIES,
          brands: idbSnapshot?.brands ?? EMPTY_BRANDS,
          brandPriceIds: idbSnapshot?.brandPriceIds ?? EMPTY_BRAND_PRICE_IDS,
          savedAt: sessionData.savedAt ?? idbSnapshot?.savedAt ?? Date.now(),
        };
      }
    }
    return hasIdb ? idbSnapshot : null;
  }, [resolvedUserId, idbSnapshot, sessionData]);

  const authUnavailable =
    !userLoading &&
    !authChecking &&
    !accessToken &&
    livePrices.length === 0 &&
    !liveLoading;

  // Only treat a live failure as lack of connection when every fetch failed,
  // so single-endpoint server errors (e.g. 500) stay in online error mode.
  const allLiveFailed =
    liveFailed &&
    loadErrorsRef.current.has('fetchPricesError') &&
    loadErrorsRef.current.has('fetchRatesError') &&
    loadErrorsRef.current.has('fetchBrandsError');

  const needsProbe =
    allLiveFailed && !isOffline && Boolean(accessToken) && !sessionLost;
  const probePending = needsProbe && probeOutcome === null;
  const connectionFailed =
    allLiveFailed && (isOffline || probeOutcome === 'connectionFailed');

  // Distinguish a real connection failure from a server 401 rejection when all
  // three staff endpoints fail (usePriceListData only reports message keys).
  useEffect(() => {
    if (!needsProbe || !accessToken) {
      setProbeOutcome(null);
      return undefined;
    }

    const fetcher = fetchWithCredsRef.current;
    if (typeof fetcher !== 'function') {
      setProbeOutcome('connectionFailed');
      return undefined;
    }

    let cancelled = false;
    setProbeOutcome(null);

    fetcher({
      accessToken,
      path: '/api/prices/rate',
      method: 'GET',
    })
      .then((res) => {
        if (cancelled) return;
        if (!isObjectResponse(res)) {
          setProbeOutcome('connectionFailed');
          return;
        }
        if (isUnauthorizedResponse(res)) {
          setRejectedToken(accessToken);
          onUnauthorizedRef.current?.();
          return;
        }
        setProbeOutcome('serverError');
      })
      .catch(() => {
        if (cancelled) return;
        setProbeOutcome('connectionFailed');
      });

    return () => {
      cancelled = true;
    };
  }, [needsProbe, accessToken]);

  const usingSaved =
    !sessionLost &&
    effectiveSaved != null &&
    (isOffline || connectionFailed || authUnavailable);

  liveRef.current = {
    isOffline,
    sessionLost,
    liveLoading,
    liveFailed,
    usingSaved,
    hasDesktopSession,
    user,
    accessToken,
    onError,
    retry,
  };

  // Persist download snapshot whenever live data finishes loading online.
  const liveReady =
    !sessionLost &&
    !isOffline &&
    !liveLoading &&
    !liveFailed &&
    livePrices.length > 0 &&
    liveRates.length > 0;

  useEffect(() => {
    if (!liveReady || resolvedUserId == null) return undefined;
    if (resolveOfflineUserId(user) !== resolvedUserId) return undefined;

    const brandsFailed = loadErrorsRef.current.has('fetchBrandsError');
    const prev = lastSavedRef.current;
    if (
      prev != null &&
      prev.userId === resolvedUserId &&
      prev.prices === livePrices &&
      prev.rates === liveRates &&
      prev.brands === liveBrands &&
      prev.brandPriceIds === liveBrandPriceIds &&
      prev.categories === contextCategories &&
      prev.brandsFailed === brandsFailed
    ) {
      return undefined;
    }

    let cancelled = false;
    const ownerId = resolvedUserId;
    saveDownloadSnapshot(
      ownerId,
      {
        prices: livePrices,
        rates: liveRates,
        brands: liveBrands,
        brandPriceIds: liveBrandPriceIds,
        categories: contextCategories,
        savedAt: Date.now(),
      },
      {
        preserveBrands: brandsFailed,
        preserveCategories: contextCategories.length === 0,
        canWrite: () => resolveOfflineUserId(liveRef.current.user) === ownerId,
      },
    )
      .then((persisted) => {
        if (
          cancelled ||
          resolveOfflineUserId(liveRef.current.user) !== ownerId
        ) {
          return;
        }
        lastSavedRef.current = {
          userId: ownerId,
          prices: livePrices,
          rates: liveRates,
          brands: liveBrands,
          brandPriceIds: liveBrandPriceIds,
          categories: contextCategories,
          brandsFailed,
        };
        setSavedState((prevState) =>
          prevState.ownerId === ownerId || prevState.ownerId == null
            ? {
                ownerId,
                snapshot: persisted,
                edits:
                  prevState.ownerId === ownerId ? prevState.edits : EMPTY_EDITS,
                loaded: true,
              }
            : prevState,
        );
      })
      .catch(() => {
        // Best-effort offline cache; never block live downloads.
      });

    return () => {
      cancelled = true;
    };
  }, [
    liveReady,
    resolvedUserId,
    user,
    livePrices,
    liveRates,
    liveBrands,
    liveBrandPriceIds,
    contextCategories,
  ]);

  // Flush buffered fetch errors only when online without falling back to saved data.
  useEffect(() => {
    if (
      liveLoading ||
      !savedLoaded ||
      errorsFlushedRef.current ||
      probePending
    ) {
      return;
    }
    errorsFlushedRef.current = true;
    if (isOffline || usingSaved || connectionFailed || sessionLost) return;

    const lastKey = Array.from(loadErrorsRef.current).pop();
    if (lastKey) liveRef.current.onError(lastKey);
  }, [
    liveLoading,
    savedLoaded,
    probePending,
    isOffline,
    usingSaved,
    connectionFailed,
    sessionLost,
  ]);

  // Populate CategoryContext from saved snapshot offline so PriceSelectionFields works.
  useEffect(() => {
    if (
      usingSaved &&
      contextCategories.length === 0 &&
      effectiveSaved != null &&
      effectiveSaved.categories.length > 0 &&
      setCategories != null
    ) {
      setCategories(effectiveSaved.categories);
    }
  }, [usingSaved, contextCategories.length, effectiveSaved, setCategories]);

  const activeEdits = edits ?? storedEdits;

  const allPrices = useMemo(() => {
    if (sessionLost) return EMPTY_PRICES;
    if (usingSaved && effectiveSaved != null) {
      if (Object.keys(activeEdits).length === 0) return effectiveSaved.prices;
      return effectiveSaved.prices.map((price) =>
        applyPatch(price, activeEdits[price.id]),
      );
    }
    return isOffline ? EMPTY_PRICES : livePrices;
  }, [
    sessionLost,
    usingSaved,
    effectiveSaved,
    activeEdits,
    isOffline,
    livePrices,
  ]);

  let rates: PriceListRate[] = liveRates;
  if (sessionLost) {
    rates = EMPTY_RATES;
  } else if (usingSaved) {
    rates = effectiveSaved?.rates ?? EMPTY_RATES;
  } else if (isOffline) {
    rates = EMPTY_RATES;
  }

  let brands: BrandProps[] = liveBrands;
  if (sessionLost) {
    brands = EMPTY_BRANDS;
  } else if (usingSaved) {
    brands = effectiveSaved?.brands ?? EMPTY_BRANDS;
  } else if (isOffline) {
    brands = EMPTY_BRANDS;
  }

  let brandPriceIds: Record<string, string[]> = liveBrandPriceIds;
  if (sessionLost) {
    brandPriceIds = EMPTY_BRAND_PRICE_IDS;
  } else if (usingSaved) {
    brandPriceIds = effectiveSaved?.brandPriceIds ?? EMPTY_BRAND_PRICE_IDS;
  } else if (isOffline) {
    brandPriceIds = EMPTY_BRAND_PRICE_IDS;
  }

  let categories: ExtendedCategory[] = contextCategories;
  if (sessionLost) {
    categories = EMPTY_CATEGORIES;
  } else if (contextCategories.length === 0 && usingSaved) {
    categories = effectiveSaved?.categories ?? EMPTY_CATEGORIES;
  }

  const needsInternet =
    !sessionLost &&
    !usingSaved &&
    savedLoaded &&
    !authChecking &&
    !probePending &&
    (isOffline || connectionFailed || authUnavailable);

  const verifyOwner = useCallback((): boolean => {
    if (sessionLost) return false;
    if (!usingSaved && verifiedOwnerRef.current == null) return true;
    const currentId = resolveOfflineUserId(user);
    if (currentId != null && currentId === resolvedUserId) return true;
    setSessionCheckTick((n) => n + 1);
    return false;
  }, [sessionLost, usingSaved, user, resolvedUserId]);

  return {
    allPrices,
    rates,
    brands,
    brandPriceIds,
    categories,
    loading: usingSaved ? false : liveLoading || probePending || authChecking,
    failed: usingSaved || sessionLost ? false : liveFailed,
    usingSaved,
    savedAt: usingSaved ? effectiveSaved?.savedAt ?? null : null,
    needsInternet,
    sessionRejected: sessionLost,
    showTryAgain: !sessionLost && !isOffline && !probePending && liveFailed,
    retry,
    verifyOwner,
  };
}
