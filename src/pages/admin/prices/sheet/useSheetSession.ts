/* eslint-disable no-continue, no-restricted-syntax */
import { isStaffGrade } from '@/lib/roles';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { AUTH_REFRESH_COOKIE_NAME } from '@/pages/lib/constants';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useStalePrices } from '@/pages/lib/StalePricesContext';
import type { ExtendedCategory, ResponseApi } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { getCookie } from '@/pages/lib/utils';
import type { User } from '@prisma/client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { SHEET_SERVER_ERROR } from '@/lib/priceSheetSave';
import { isObjectResponse, isUnauthorizedResponse } from './authResponse';
import { cookieUserId } from './cookieUser';
import {
  applyChanges,
  emptyHistory,
  forgetIds,
  keepMine as keepMineEdit,
  markResults,
  pushStep,
  rebase,
  redo as redoEdits,
  settleSaved,
  toRequest,
  undo as undoEdits,
  type History,
  type SaveRequestItem,
} from './edits';
import { keepOfflineCopy } from './offlineCopy';
import {
  clearSheetData,
  openStore,
  readOwner,
  writeOwner,
  type SheetStore,
} from './store';
import type {
  CellChange,
  SheetEdit,
  SheetEdits,
  SheetNotice,
  SheetPrice,
  SheetRate,
} from './types';

export type SheetStatus =
  | 'loading'
  | 'ready'
  | 'signedOut'
  | 'denied'
  | 'busy'
  | 'empty';

export type SheetMessageKey =
  | 'saved'
  | 'saveFailed'
  | 'loadFailed'
  | 'queued'
  | 'needsAttention';

export interface SheetMessage {
  key: SheetMessageKey;
  count?: number;
}

export interface SheetSavingProgress {
  done: number;
  total: number;
}

export interface SheetSession {
  status: SheetStatus;
  prices: SheetPrice[];
  pricesById: Map<string, SheetPrice>;
  rates: SheetRate[];
  categories: ExtendedCategory[];
  edits: SheetEdits;
  savedAt: number | null;
  modifiedAt?: number | null;
  dataVersion: number;
  online: boolean;
  saving: SheetSavingProgress | null;
  queuedCount: number;
  storageFailed: boolean;
  needsSignIn: boolean;
  canUndo: boolean;
  canRedo: boolean;
  message: SheetMessage | null;
  clearMessage(): void;
  change(changes: CellChange[]): CellChange[];
  undo(): void;
  redo(): void;
  save(): void;
  refresh(): Promise<boolean>;
  discardAll(): void;
  discard(ids: string[]): void;
  keepMine(id: string): void;
  keepTheirs(id: string): void;
}

interface RawRate extends SheetRate {
  currency?: string;
}

interface SheetSaveResult {
  saved: SheetPrice[];
  conflicts: SheetPrice[];
  missing: string[];
  saleInvalid: string[];
  choiceGone?: string[];
}

interface UserSessionPayload {
  accessToken: string;
  user: User;
}

type RefreshOutcome =
  | 'ok'
  | 'connectionError'
  | 'unauthorized'
  | 'serverError'
  | 'aborted';

const REQUEST_TIMEOUT_MS = 30_000;
const PRICES_TIMEOUT_MS = 90_000;
const RESUME_INTERVAL_MS = 20_000;
const RECONNECT_REFRESH_INTERVAL_MS = 60_000;
const VISIBILITY_REFRESH_MS = 5 * 60 * 1000;
const MAX_STALE_REREADS = 5;
const TAB_LOCK_NAME = 'price-sheet';

const BLOCKED_NOTICES = new Set<SheetNotice>([
  'conflict',
  'missing',
  'saleInvalid',
  'choiceGone',
]);

export { cookieUserId };

class RequestTimeoutError extends Error {
  constructor() {
    super('Request timed out');
    this.name = 'RequestTimeoutError';
  }
}

function isBrowserOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

function acquireTabLock(): Promise<{
  granted: boolean;
  release: () => void;
}> {
  if (
    typeof navigator === 'undefined' ||
    navigator.locks == null ||
    typeof navigator.locks.request !== 'function'
  ) {
    return Promise.resolve({ granted: true, release: () => undefined });
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (granted: boolean, release: () => void) => {
      if (settled) return;
      settled = true;
      resolve({ granted, release });
    };

    try {
      navigator.locks
        .request(TAB_LOCK_NAME, { ifAvailable: true }, (lock) => {
          if (lock == null) {
            finish(false, () => undefined);
            return undefined;
          }
          return new Promise<void>((holdResolve) => {
            finish(true, holdResolve);
          });
        })
        .catch(() => {
          finish(true, () => undefined);
        });
    } catch {
      finish(true, () => undefined);
    }
  });
}

export function useSheetSession(): SheetSession {
  const {
    user,
    setUser,
    accessToken,
    setAccessToken,
    isLoading: userLoading,
  } = useUserContext();
  const { categories: contextCategories } = useCategoryContext();
  const { refresh: refreshStalePrices } = useStalePrices();
  const fetchWithCreds = useFetchWithCreds();

  const [status, setStatus] = useState<SheetStatus>('loading');
  const [prices, setPrices] = useState<SheetPrice[]>([]);
  const [rates, setRates] = useState<SheetRate[]>([]);
  const [snapshotCategories, setSnapshotCategories] = useState<
    ExtendedCategory[]
  >([]);
  const [edits, setEdits] = useState<SheetEdits>({});
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [modifiedAt, setModifiedAt] = useState<number | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [browserOnline, setBrowserOnline] = useState(true);
  const [connectionFailed, setConnectionFailed] = useState(false);
  const [saving, setSaving] = useState<SheetSavingProgress | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [message, setMessage] = useState<SheetMessage | null>(null);
  const [historyFlags, setHistoryFlags] = useState({
    canUndo: false,
    canRedo: false,
  });

  // Live mirrors so callbacks never close over stale state or rotated tokens.
  const mountedRef = useRef(true);
  const userRef = useRef(user);
  userRef.current = user;
  const userLoadingRef = useRef(userLoading);
  userLoadingRef.current = userLoading;
  const accessTokenRef = useRef(accessToken);
  accessTokenRef.current = accessToken;
  const setUserRef = useRef(setUser);
  setUserRef.current = setUser;
  const setAccessTokenRef = useRef(setAccessToken);
  setAccessTokenRef.current = setAccessToken;
  const fetchWithCredsRef = useRef(fetchWithCreds);
  fetchWithCredsRef.current = fetchWithCreds;
  const refreshStalePricesRef = useRef(refreshStalePrices);
  refreshStalePricesRef.current = refreshStalePrices;
  const contextCategoriesRef = useRef(contextCategories);
  contextCategoriesRef.current = contextCategories;

  const pricesRef = useRef<SheetPrice[]>([]);
  const pricesByIdRef = useRef<Map<string, SheetPrice>>(new Map());
  const ratesRef = useRef<SheetRate[]>([]);
  const snapshotCategoriesRef = useRef<ExtendedCategory[]>([]);
  const editsRef = useRef<SheetEdits>({});
  const historyRef = useRef<History>(emptyHistory());
  const savedAtRef = useRef<number | null>(null);
  const modifiedAtRef = useRef<number | null>(null);
  const hasDataRef = useRef(false);
  const statusRef = useRef<SheetStatus>('loading');
  statusRef.current = status;

  const storeRef = useRef<SheetStore | null>(null);
  const activeUserIdRef = useRef<string | null>(null);
  const storeLoadPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const initialNetworkUserIdRef = useRef<string | null>(null);
  const nullUserProbeEpochRef = useRef(-1);
  const ownerEpochRef = useRef(0);
  const lockGrantedRef = useRef(false);
  const lockReleaseRef = useRef<(() => void) | null>(null);
  const blockedRef = useRef(false);

  const saveActivitySeqRef = useRef(0);
  const refreshSentSeqRef = useRef(0);
  const lastAppliedRefreshSeqRef = useRef(0);
  const refreshInFlightCountRef = useRef(0);
  const senderRunningRef = useRef(false);
  const hasFreshNetworkLoadRef = useRef(false);
  const needsRebaseBeforeSendRef = useRef(false);
  const offlineCopyDoneRef = useRef(false);
  const hiddenAtRef = useRef<number | null>(null);
  const lastRefreshAtRef = useRef<number>(0);
  const activeTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const withTimeout = useCallback(
    <T>(promise: Promise<T>, ms = REQUEST_TIMEOUT_MS): Promise<T> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          if (timer !== undefined) activeTimersRef.current.delete(timer);
          reject(new RequestTimeoutError());
        }, ms);
        activeTimersRef.current.add(timer);
      });
      return Promise.race([promise, timeout]).finally(() => {
        if (timer !== undefined) {
          clearTimeout(timer);
          activeTimersRef.current.delete(timer);
        }
      });
    },
    [],
  );

  const updateHistory = useCallback((next: History) => {
    if (next === historyRef.current) return;
    historyRef.current = next;
    const canUndo = next.past.length > 0;
    const canRedo = next.future.length > 0;
    setHistoryFlags((prev) =>
      prev.canUndo === canUndo && prev.canRedo === canRedo
        ? prev
        : { canUndo, canRedo },
    );
  }, []);

  const applyPrices = useCallback((nextPrices: SheetPrice[]) => {
    pricesRef.current = nextPrices;
    pricesByIdRef.current = new Map(nextPrices.map((p) => [p.id, p]));
    setPrices(nextPrices);
  }, []);

  // Single funnel for all edit mutations: updates ref synchronously and
  // persists the delta to IndexedDB.
  const commitEdits = useCallback((next: SheetEdits) => {
    const prev = editsRef.current;
    if (prev === next) return;
    editsRef.current = next;
    setEdits(next);
    const store = storeRef.current;
    if (store != null) {
      store.saveEdits(prev, next).catch(() => {
        if (mountedRef.current) setStorageFailed(true);
      });
    }
  }, []);

  const resetSheetData = useCallback(
    (nextStatus: SheetStatus) => {
      applyPrices([]);
      ratesRef.current = [];
      setRates([]);
      snapshotCategoriesRef.current = [];
      setSnapshotCategories([]);
      editsRef.current = {};
      setEdits({});
      updateHistory(emptyHistory());
      savedAtRef.current = null;
      setSavedAt(null);
      modifiedAtRef.current = null;
      setModifiedAt(null);
      hasDataRef.current = false;
      setSaving(null);
      setMessage(null);
      setNeedsSignIn(false);
      setStorageFailed(false);
      setStatus(nextStatus);
    },
    [applyPrices, updateHistory],
  );

  const hasQueuedEdits = useCallback(
    () => Object.values(editsRef.current).some((e) => e.queued === true),
    [],
  );

  const currentCategoriesToSave = useCallback((): ExtendedCategory[] => {
    return contextCategoriesRef.current.length > 0
      ? contextCategoriesRef.current
      : snapshotCategoriesRef.current;
  }, []);

  const persistSnapshot = useCallback(
    (
      nextPrices: SheetPrice[],
      nextRates: SheetRate[],
      nextSavedAt: number,
      nextModifiedAt?: number | null,
    ) => {
      const cats = currentCategoriesToSave();
      snapshotCategoriesRef.current = cats;
      setSnapshotCategories(cats);
      const store = storeRef.current;
      if (store == null) return;
      store
        .saveSnapshot({
          prices: nextPrices,
          rates: nextRates,
          categories: cats,
          savedAt: nextSavedAt,
          ...(nextModifiedAt != null ? { modifiedAt: nextModifiedAt } : {}),
        })
        .catch(() => {
          if (mountedRef.current) setStorageFailed(true);
        });
    },
    [currentCategoriesToSave],
  );

  const closeCurrentStore = useCallback(() => {
    if (storeRef.current != null) {
      storeRef.current.close();
      storeRef.current = null;
    }
  }, []);

  const denyAccess = useCallback(() => {
    blockedRef.current = true;
    ownerEpochRef.current += 1;
    closeCurrentStore();
    activeUserIdRef.current = null;
    resetSheetData('denied');
    clearSheetData();
  }, [closeCurrentStore, resetSheetData]);

  // Stops the session when another tab signed out or switched users.
  const checkSessionCookie = useCallback((): boolean => {
    if (!mountedRef.current || blockedRef.current) return false;

    const rawCookie = getCookie(AUTH_REFRESH_COOKIE_NAME);
    if (!rawCookie) {
      blockedRef.current = true;
      ownerEpochRef.current += 1;
      senderRunningRef.current = false;
      closeCurrentStore();
      activeUserIdRef.current = null;
      resetSheetData('signedOut');
      return false;
    }

    const activeId = activeUserIdRef.current;
    if (activeId != null && cookieUserId() !== activeId) {
      blockedRef.current = true;
      ownerEpochRef.current += 1;
      senderRunningRef.current = false;
      closeCurrentStore();
      activeUserIdRef.current = null;
      resetSheetData('loading');
      if (typeof window !== 'undefined') {
        try {
          window.location.reload();
        } catch {
          // Ignore navigation errors in non-browser test environments.
        }
      }
      return false;
    }

    return true;
  }, [closeCurrentStore, resetSheetData]);

  const loadStoreForUser = useCallback(
    async (userId: string, epoch: number): Promise<void> => {
      try {
        const store = await openStore(userId);
        if (!mountedRef.current || ownerEpochRef.current !== epoch) {
          store.close();
          return;
        }
        storeRef.current = store;

        const [snapshot, loadedEdits] = await Promise.all([
          store.loadSnapshot(),
          store.loadEdits(),
        ]);
        if (!mountedRef.current || ownerEpochRef.current !== epoch) {
          return;
        }

        editsRef.current = loadedEdits;
        setEdits(loadedEdits);
        updateHistory(emptyHistory());

        if (Object.values(loadedEdits).some((e) => e.queued === true)) {
          needsRebaseBeforeSendRef.current = true;
        }

        if (snapshot != null) {
          applyPrices(snapshot.prices);
          ratesRef.current = snapshot.rates;
          setRates(snapshot.rates);
          snapshotCategoriesRef.current = snapshot.categories;
          setSnapshotCategories(snapshot.categories);
          savedAtRef.current = snapshot.savedAt;
          setSavedAt(snapshot.savedAt);
          modifiedAtRef.current = snapshot.modifiedAt ?? null;
          setModifiedAt(snapshot.modifiedAt ?? null);
          hasDataRef.current = true;
          setStatus('ready');
        } else if (!isBrowserOnline()) {
          setStatus('empty');
        }
      } catch {
        if (!mountedRef.current || ownerEpochRef.current !== epoch) return;
        setStorageFailed(true);
        if (!isBrowserOnline() && !hasDataRef.current) {
          setStatus('empty');
        }
      }
    },
    [applyPrices, updateHistory],
  );

  // Recovers an access token via /api/user when the page was opened offline.
  const ensureAccessToken = useCallback(
    async (
      epoch: number,
    ): Promise<
      | 'ok'
      | 'connectionError'
      | 'unauthorized'
      | 'serverError'
      | 'switched'
      | 'denied'
    > => {
      if (accessTokenRef.current) return 'ok';
      if (!isBrowserOnline()) {
        setBrowserOnline(false);
        return 'connectionError';
      }

      try {
        const httpRes = await withTimeout(
          fetch('/api/user', {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
          }),
        );

        if (!mountedRef.current || ownerEpochRef.current !== epoch) {
          return 'switched';
        }

        const httpStatus =
          typeof httpRes.status === 'number' ? httpRes.status : null;
        if (httpStatus === 401) {
          setConnectionFailed(false);
          setNeedsSignIn(true);
          return 'unauthorized';
        }
        if (httpStatus != null && httpStatus >= 500) {
          setConnectionFailed(false);
          return 'serverError';
        }

        const raw = await withTimeout(httpRes.json());

        if (!mountedRef.current || ownerEpochRef.current !== epoch) {
          return 'switched';
        }
        if (!isObjectResponse(raw)) {
          setConnectionFailed(true);
          return 'connectionError';
        }

        setConnectionFailed(false);
        const res = raw as ResponseApi<UserSessionPayload>;
        if (isUnauthorizedResponse(res)) {
          setNeedsSignIn(true);
          return 'unauthorized';
        }
        if (!res.success || !res.data?.accessToken || !res.data?.user) {
          return 'serverError';
        }

        const { accessToken: fetchedToken, user: fetchedUser } = res.data;
        accessTokenRef.current = fetchedToken;
        userRef.current = fetchedUser;
        setAccessTokenRef.current(fetchedToken);
        setUserRef.current(fetchedUser);
        setNeedsSignIn(false);

        if (!isStaffGrade(fetchedUser.grade)) {
          denyAccess();
          return 'denied';
        }

        if (
          activeUserIdRef.current != null &&
          activeUserIdRef.current !== fetchedUser.id
        ) {
          ownerEpochRef.current += 1;
          closeCurrentStore();
          activeUserIdRef.current = null;
          resetSheetData('loading');
          return 'switched';
        }

        writeOwner({ id: fetchedUser.id, grade: fetchedUser.grade });
        initialNetworkUserIdRef.current = fetchedUser.id;
        return 'ok';
      } catch {
        if (!mountedRef.current || ownerEpochRef.current !== epoch) {
          return 'switched';
        }
        setConnectionFailed(true);
        return 'connectionError';
      }
    },
    [closeCurrentStore, denyAccess, resetSheetData, withTimeout],
  );

  const runRefresh = useCallback(
    async (options: {
      userRequested: boolean;
      fromResume?: boolean;
    }): Promise<RefreshOutcome> => {
      if (!mountedRef.current || blockedRef.current) return 'aborted';
      if (!checkSessionCookie()) return 'aborted';
      const epoch = ownerEpochRef.current;

      if (!isBrowserOnline()) {
        setBrowserOnline(false);
        needsRebaseBeforeSendRef.current = true;
        if (!options.fromResume) {
          if (options.userRequested || !hasDataRef.current) {
            setMessage({ key: 'loadFailed' });
          }
          if (!hasDataRef.current) setStatus('empty');
        }
        return 'connectionError';
      }

      refreshInFlightCountRef.current += 1;
      try {
        const tokenStatus = await ensureAccessToken(epoch);
        if (tokenStatus !== 'ok') {
          if (
            tokenStatus === 'connectionError' &&
            !options.fromResume &&
            mountedRef.current &&
            ownerEpochRef.current === epoch
          ) {
            needsRebaseBeforeSendRef.current = true;
            if (options.userRequested || !hasDataRef.current) {
              setMessage({ key: 'loadFailed' });
            }
            if (!hasDataRef.current) setStatus('empty');
          } else if (
            tokenStatus === 'serverError' &&
            !options.fromResume &&
            mountedRef.current &&
            ownerEpochRef.current === epoch
          ) {
            if (options.userRequested || !hasDataRef.current) {
              setMessage({ key: 'loadFailed' });
            }
            if (!hasDataRef.current) setStatus('empty');
          }
          if (tokenStatus === 'connectionError') return 'connectionError';
          if (tokenStatus === 'unauthorized') return 'unauthorized';
          if (tokenStatus === 'serverError') return 'serverError';
          return 'aborted';
        }

        for (let attempt = 0; attempt <= MAX_STALE_REREADS; attempt += 1) {
          if (!mountedRef.current || ownerEpochRef.current !== epoch) {
            return 'aborted';
          }
          if (!checkSessionCookie()) return 'aborted';
          const token = accessTokenRef.current;
          if (!token) return 'unauthorized';

          const saveSeqAtSend = saveActivitySeqRef.current;
          refreshSentSeqRef.current += 1;
          const sentSeq = refreshSentSeqRef.current;

          try {
            const [pricesRaw, ratesRaw] = await Promise.all([
              withTimeout(
                fetchWithCredsRef.current<SheetPrice[]>({
                  accessToken: token,
                  path: '/api/prices',
                  method: 'GET',
                }),
                PRICES_TIMEOUT_MS,
              ),
              withTimeout(
                fetchWithCredsRef.current<RawRate[]>({
                  accessToken: token,
                  path: '/api/prices/rate',
                  method: 'GET',
                }),
                REQUEST_TIMEOUT_MS,
              ),
            ]);

            if (!mountedRef.current || ownerEpochRef.current !== epoch) {
              return 'aborted';
            }

            if (!isObjectResponse(pricesRaw) || !isObjectResponse(ratesRaw)) {
              setConnectionFailed(true);
              needsRebaseBeforeSendRef.current = true;
              if (!options.fromResume) {
                if (options.userRequested || !hasDataRef.current) {
                  setMessage({ key: 'loadFailed' });
                }
                if (!hasDataRef.current) setStatus('empty');
              }
              return 'connectionError';
            }

            setConnectionFailed(false);

            if (
              isUnauthorizedResponse(pricesRaw) ||
              isUnauthorizedResponse(ratesRaw)
            ) {
              setNeedsSignIn(true);
              return 'unauthorized';
            }

            // Drop stale prices if any save started or finished in the meantime.
            if (saveActivitySeqRef.current !== saveSeqAtSend) {
              continue;
            }

            if (sentSeq < lastAppliedRefreshSeqRef.current) {
              return 'aborted';
            }

            if (
              !pricesRaw.success ||
              !Array.isArray(pricesRaw.data) ||
              !ratesRaw.success ||
              !Array.isArray(ratesRaw.data)
            ) {
              if (!options.fromResume) {
                if (options.userRequested || !hasDataRef.current) {
                  setMessage({ key: 'loadFailed' });
                }
                if (!hasDataRef.current) setStatus('empty');
              }
              return 'serverError';
            }

            const freshPrices = pricesRaw.data;
            const tmtRates: SheetRate[] = ratesRaw.data
              .filter((r) => String(r.currency) === 'TMT')
              .map(({ id, name, rate, isDefault }) => ({
                id,
                name,
                rate,
                isDefault,
              }));

            lastAppliedRefreshSeqRef.current = sentSeq;
            const freshById = new Map(freshPrices.map((p) => [p.id, p]));
            const prevEdits = editsRef.current;
            const rebased = rebase(prevEdits, freshById, tmtRates);

            const changedOrVanished: string[] = [];
            for (const id of Object.keys(prevEdits)) {
              if (rebased[id] !== prevEdits[id]) {
                changedOrVanished.push(id);
              }
            }
            if (changedOrVanished.length > 0) {
              updateHistory(forgetIds(historyRef.current, changedOrVanished));
            }

            applyPrices(freshPrices);
            ratesRef.current = tmtRates;
            setRates(tmtRates);
            if (rebased !== prevEdits) {
              commitEdits(rebased);
            }

            const now = Date.now();
            savedAtRef.current = now;
            setSavedAt(now);
            modifiedAtRef.current = null;
            setModifiedAt(null);
            setDataVersion((v) => v + 1);
            lastRefreshAtRef.current = now;
            hasDataRef.current = true;
            hasFreshNetworkLoadRef.current = true;
            needsRebaseBeforeSendRef.current = false;
            setNeedsSignIn(false);
            setStatus('ready');

            persistSnapshot(freshPrices, tmtRates, now);

            if (!offlineCopyDoneRef.current) {
              offlineCopyDoneRef.current = true;
              keepOfflineCopy();
            }

            return 'ok';
          } catch {
            if (!mountedRef.current || ownerEpochRef.current !== epoch) {
              return 'aborted';
            }
            setConnectionFailed(true);
            needsRebaseBeforeSendRef.current = true;
            if (!options.fromResume) {
              if (options.userRequested || !hasDataRef.current) {
                setMessage({ key: 'loadFailed' });
              }
              if (!hasDataRef.current) setStatus('empty');
            }
            return 'connectionError';
          }
        }

        return 'aborted';
      } finally {
        refreshInFlightCountRef.current -= 1;
      }
    },
    [
      applyPrices,
      checkSessionCookie,
      commitEdits,
      ensureAccessToken,
      persistSnapshot,
      updateHistory,
      withTimeout,
    ],
  );

  const runSender = useCallback(
    async (options: {
      fromUserSave: boolean;
      silent?: boolean;
      quietFailures?: boolean;
    }): Promise<void> => {
      if (
        senderRunningRef.current ||
        !mountedRef.current ||
        blockedRef.current
      ) {
        return;
      }
      if (!hasQueuedEdits()) return;
      if (!checkSessionCookie()) return;

      const epoch = ownerEpochRef.current;
      const suppressRetryableMessage = Boolean(
        options.silent || options.quietFailures,
      );

      if (!isBrowserOnline()) {
        setBrowserOnline(false);
        needsRebaseBeforeSendRef.current = true;
        if (options.fromUserSave && !suppressRetryableMessage) {
          setMessage({ key: 'queued' });
        }
        return;
      }

      senderRunningRef.current = true;
      let totalSaved = 0;
      let anyChunkApplied = false;
      let anyRowRejected = false;
      let sawConflicts = false;
      let aborted = false;
      let abortedByRetryable = false;
      let processedCount = 0;
      const refusedIds = new Set<string>();
      // Rows the server failed on: still queued, left for a later pass.
      const heldIds = new Set<string>();
      let serverErrors = 0;

      const unqueueIds = (ids: string[]) => {
        const current = editsRef.current;
        let unqueued: SheetEdits | null = null;
        for (const id of ids) {
          const edit = current[id];
          if (edit != null && edit.queued) {
            if (unqueued == null) unqueued = { ...current };
            const copy: SheetEdit = { ...edit };
            delete copy.queued;
            unqueued[id] = copy;
          }
        }
        if (unqueued != null) commitEdits(unqueued);
      };

      const sendBatch = async (
        batch: SaveRequestItem[],
        sentById: SheetEdits,
      ): Promise<
        | 'ok'
        | 'rejected'
        | 'serverError'
        | 'connectionError'
        | 'unauthorized'
        | 'sessionEnded'
      > => {
        if (!mountedRef.current || ownerEpochRef.current !== epoch) {
          return 'sessionEnded';
        }
        if (!checkSessionCookie()) return 'sessionEnded';

        const token = accessTokenRef.current;
        if (!token) {
          setNeedsSignIn(true);
          needsRebaseBeforeSendRef.current = true;
          return 'unauthorized';
        }

        saveActivitySeqRef.current += 1;

        let raw: unknown;
        try {
          raw = await withTimeout(
            fetchWithCredsRef.current<SheetSaveResult>({
              accessToken: token,
              path: '/api/prices/sheet',
              method: 'POST',
              body: { edits: batch },
            }),
          );
        } catch {
          saveActivitySeqRef.current += 1;
          if (!mountedRef.current || ownerEpochRef.current !== epoch) {
            return 'sessionEnded';
          }
          setConnectionFailed(true);
          needsRebaseBeforeSendRef.current = true;
          if (!suppressRetryableMessage) {
            setMessage({ key: 'queued' });
          }
          return 'connectionError';
        }

        saveActivitySeqRef.current += 1;
        if (!mountedRef.current || ownerEpochRef.current !== epoch) {
          return 'sessionEnded';
        }

        if (!isObjectResponse(raw)) {
          setConnectionFailed(true);
          needsRebaseBeforeSendRef.current = true;
          if (!suppressRetryableMessage) {
            setMessage({ key: 'queued' });
          }
          return 'connectionError';
        }

        setConnectionFailed(false);
        const res = raw as ResponseApi<SheetSaveResult>;

        if (isUnauthorizedResponse(res)) {
          setNeedsSignIn(true);
          needsRebaseBeforeSendRef.current = true;
          return 'unauthorized';
        }

        if (!res.success && res.message === SHEET_SERVER_ERROR) {
          return 'serverError';
        }

        if (!res.success || res.data == null) {
          return 'rejected';
        }

        const savedRows = Array.isArray(res.data.saved) ? res.data.saved : [];
        const conflictRows = Array.isArray(res.data.conflicts)
          ? res.data.conflicts
          : [];
        const missingIds = Array.isArray(res.data.missing)
          ? res.data.missing
          : [];
        const saleInvalidIds = Array.isArray(res.data.saleInvalid)
          ? res.data.saleInvalid
          : [];
        const choiceGoneIds = Array.isArray(res.data.choiceGone)
          ? res.data.choiceGone
          : [];

        // Replace saved and conflict rows in prices.
        const updatedRows = [...savedRows, ...conflictRows];
        if (updatedRows.length > 0) {
          const byId = new Map(updatedRows.map((row) => [row.id, row]));
          applyPrices(pricesRef.current.map((row) => byId.get(row.id) ?? row));
        }

        const currentEdits = editsRef.current;
        let nextEdits = settleSaved(currentEdits, sentById, savedRows);

        // If the admin edited a saved row and pressed Save again while this
        // chunk was in flight, keep the newer edit queued for the next pass.
        for (const savedRow of savedRows) {
          const prevEdit = currentEdits[savedRow.id];
          const sentEdit = sentById[savedRow.id];
          const settledEdit = nextEdits[savedRow.id];
          if (
            prevEdit != null &&
            prevEdit !== sentEdit &&
            prevEdit.queued &&
            settledEdit != null &&
            !settledEdit.queued
          ) {
            if (nextEdits === currentEdits) nextEdits = { ...nextEdits };
            nextEdits[savedRow.id] = { ...settledEdit, queued: true };
          }
        }

        nextEdits = markResults(nextEdits, {
          conflicts: conflictRows,
          missing: missingIds,
          saleInvalid: saleInvalidIds,
          choiceGone: choiceGoneIds,
        });

        // Guard against an incomplete server answer leaving an untouched item queued.
        for (const item of batch) {
          const sentEdit = sentById[item.id];
          const afterEdit = nextEdits[item.id];
          if (sentEdit != null && afterEdit === sentEdit && afterEdit.queued) {
            if (nextEdits === currentEdits) nextEdits = { ...nextEdits };
            const copy: SheetEdit = { ...afterEdit };
            delete copy.queued;
            nextEdits[item.id] = copy;
          }
        }

        commitEdits(nextEdits);

        if (savedRows.length > 0) {
          updateHistory(
            forgetIds(
              historyRef.current,
              savedRows.map((row) => row.id),
            ),
          );
        }

        totalSaved += savedRows.length;
        if (conflictRows.length > 0) sawConflicts = true;
        for (const row of conflictRows) refusedIds.add(row.id);
        for (const id of missingIds) refusedIds.add(id);
        for (const id of saleInvalidIds) refusedIds.add(id);
        for (const id of choiceGoneIds) refusedIds.add(id);
        anyChunkApplied = true;
        return 'ok';
      };

      try {
        const tokenStatus = await ensureAccessToken(epoch);
        if (tokenStatus !== 'ok') {
          if (
            tokenStatus === 'connectionError' &&
            mountedRef.current &&
            ownerEpochRef.current === epoch
          ) {
            needsRebaseBeforeSendRef.current = true;
            if (!suppressRetryableMessage) {
              setMessage({ key: 'queued' });
            }
          } else if (
            tokenStatus === 'serverError' &&
            mountedRef.current &&
            ownerEpochRef.current === epoch
          ) {
            if (!suppressRetryableMessage) {
              setMessage({ key: 'saveFailed' });
            }
          }
          aborted = true;
          return;
        }

        if (
          needsRebaseBeforeSendRef.current ||
          !hasFreshNetworkLoadRef.current
        ) {
          const queuedBefore = Object.values(editsRef.current)
            .filter((e) => e.queued === true)
            .map((e) => e.id);

          const refreshOutcome = await runRefresh({
            userRequested: false,
            fromResume: true,
          });
          if (!mountedRef.current || ownerEpochRef.current !== epoch) {
            aborted = true;
            return;
          }

          if (refreshOutcome !== 'ok') {
            if (!suppressRetryableMessage) {
              if (refreshOutcome === 'connectionError') {
                setMessage({ key: 'queued' });
              } else if (refreshOutcome === 'serverError') {
                setMessage({ key: 'saveFailed' });
              }
            }
            aborted = true;
            return;
          }

          const remainingAfterRebase = Object.values(editsRef.current).filter(
            (e) => e.queued === true,
          );
          if (remainingAfterRebase.length === 0) {
            const attentionFromRebase = queuedBefore.filter(
              (id) => editsRef.current[id]?.notice != null,
            ).length;
            if (attentionFromRebase > 0 && !options.silent) {
              setMessage({
                key: 'needsAttention',
                count: attentionFromRebase,
              });
            }
            return;
          }
        }

        while (mountedRef.current && ownerEpochRef.current === epoch) {
          const queuedEdits = Object.values(editsRef.current).filter(
            (e) => e.queued === true && !heldIds.has(e.id),
          );
          if (queuedEdits.length === 0) break;

          const chunks = toRequest(queuedEdits);
          const chunk = chunks[0];
          if (chunk == null || chunk.length === 0) break;

          const sentById: SheetEdits = {};
          for (const item of chunk) {
            const live = editsRef.current[item.id];
            if (live != null) sentById[item.id] = live;
          }

          const totalTarget = processedCount + queuedEdits.length;
          setSaving({ done: processedCount, total: totalTarget });

          const outcome = await sendBatch(chunk, sentById);
          if (
            outcome === 'connectionError' ||
            outcome === 'unauthorized' ||
            outcome === 'sessionEnded'
          ) {
            aborted = true;
            if (outcome === 'connectionError') abortedByRetryable = true;
            break;
          }

          if (outcome === 'ok') {
            serverErrors = 0;
            processedCount += chunk.length;
            setSaving({
              done: processedCount,
              total: Math.max(totalTarget, processedCount),
            });
            continue;
          }

          // Chunk failed with non-Unauthorized success:false.
          if (chunk.length === 1) {
            if (outcome === 'serverError') {
              heldIds.add(chunk[0].id);
              serverErrors += 1;
              processedCount += 1;
              if (serverErrors < 2) continue;
              aborted = true;
              abortedByRetryable = true;
              break;
            }
            unqueueIds([chunk[0].id]);
            anyRowRejected = true;
            processedCount += 1;
            setSaving({
              done: processedCount,
              total: Math.max(totalTarget, processedCount),
            });
            continue;
          }

          // Isolate bad rows by resending the chunk's edits one by one.
          for (const singleItem of chunk) {
            if (!mountedRef.current || ownerEpochRef.current !== epoch) {
              aborted = true;
              break;
            }
            const liveEdit = editsRef.current[singleItem.id];
            if (liveEdit == null || !liveEdit.queued) {
              processedCount += 1;
              setSaving({
                done: processedCount,
                total: Math.max(totalTarget, processedCount),
              });
              continue;
            }
            const itemToSend = toRequest([liveEdit])[0]?.[0] ?? singleItem;
            const singleOutcome = await sendBatch([itemToSend], {
              [singleItem.id]: liveEdit,
            });
            if (
              singleOutcome === 'connectionError' ||
              singleOutcome === 'unauthorized' ||
              singleOutcome === 'sessionEnded'
            ) {
              aborted = true;
              if (singleOutcome === 'connectionError') {
                abortedByRetryable = true;
              }
              break;
            }
            if (singleOutcome === 'rejected') {
              unqueueIds([singleItem.id]);
              anyRowRejected = true;
            }
            if (singleOutcome === 'serverError') {
              heldIds.add(singleItem.id);
              serverErrors += 1;
              // Two in a row means the server, not a row.
              if (serverErrors >= 2) {
                aborted = true;
                abortedByRetryable = true;
                break;
              }
            } else {
              serverErrors = 0;
            }
            processedCount += 1;
            setSaving({
              done: processedCount,
              total: Math.max(totalTarget, processedCount),
            });
          }

          if (aborted) break;
        }

        if (!mountedRef.current || ownerEpochRef.current !== epoch) return;

        let freshSnapshotPersisted = false;
        if (sawConflicts && !aborted) {
          const postConflictRefresh = await runRefresh({
            userRequested: false,
          });
          if (!mountedRef.current || ownerEpochRef.current !== epoch) return;
          freshSnapshotPersisted = postConflictRefresh === 'ok';
        }

        if (anyChunkApplied) {
          if (!freshSnapshotPersisted && savedAtRef.current != null) {
            const nextModifiedAt = Math.max(
              Date.now(),
              (modifiedAtRef.current ?? savedAtRef.current) + 1,
            );
            modifiedAtRef.current = nextModifiedAt;
            setModifiedAt(nextModifiedAt);
            persistSnapshot(
              pricesRef.current,
              ratesRef.current,
              savedAtRef.current,
              nextModifiedAt,
            );
          }
          if (!freshSnapshotPersisted) {
            setDataVersion((v) => v + 1);
          }
          refreshStalePricesRef.current();
        }

        const anyRowFailed = anyRowRejected || heldIds.size > 0;
        const showSaveFailed = options.quietFailures
          ? anyRowRejected
          : anyRowFailed;

        if (aborted && !options.silent) {
          if (showSaveFailed) {
            setMessage({ key: 'saveFailed' });
          } else if (options.quietFailures && abortedByRetryable) {
            const attentionCount = Array.from(refusedIds).filter(
              (id) => editsRef.current[id]?.notice != null,
            ).length;
            if (attentionCount > 0) {
              setMessage({ key: 'needsAttention', count: attentionCount });
            } else if (totalSaved > 0) {
              setMessage({ key: 'saved', count: totalSaved });
            }
          }
        }

        if (!aborted && !options.silent) {
          const attentionCount = Array.from(refusedIds).filter(
            (id) => editsRef.current[id]?.notice != null,
          ).length;

          if (showSaveFailed) {
            setMessage({ key: 'saveFailed' });
          } else if (attentionCount > 0) {
            setMessage({ key: 'needsAttention', count: attentionCount });
          } else if (totalSaved > 0) {
            setMessage({ key: 'saved', count: totalSaved });
          }
        }
      } finally {
        if (ownerEpochRef.current === epoch) {
          senderRunningRef.current = false;
          if (mountedRef.current) {
            setSaving(null);
            // Held rows wait for the retry timer.
            if (!aborted && heldIds.size === 0 && hasQueuedEdits()) {
              runSender({
                fromUserSave: false,
                ...(options.quietFailures ? { quietFailures: true } : {}),
              });
            }
          }
        }
      }
    },
    [
      applyPrices,
      checkSessionCookie,
      commitEdits,
      ensureAccessToken,
      hasQueuedEdits,
      persistSnapshot,
      runRefresh,
      updateHistory,
      withTimeout,
    ],
  );

  const reconcileOwnerAndNetwork = useCallback(() => {
    if (!mountedRef.current || !lockGrantedRef.current || blockedRef.current) {
      return;
    }

    const currentUser = userRef.current;
    const isLoadingUser = userLoadingRef.current;
    const token = accessTokenRef.current;

    if (currentUser != null) {
      if (!isStaffGrade(currentUser.grade)) {
        denyAccess();
        return;
      }

      writeOwner({ id: currentUser.id, grade: currentUser.grade });

      if (activeUserIdRef.current !== currentUser.id) {
        const isSwitch = activeUserIdRef.current != null;
        ownerEpochRef.current += 1;
        const epoch = ownerEpochRef.current;
        closeCurrentStore();
        activeUserIdRef.current = currentUser.id;
        initialNetworkUserIdRef.current = null;
        hasFreshNetworkLoadRef.current = false;
        needsRebaseBeforeSendRef.current = false;
        senderRunningRef.current = false;

        if (isSwitch) {
          resetSheetData('loading');
        }

        storeLoadPromiseRef.current = loadStoreForUser(currentUser.id, epoch);
      }

      if (token && initialNetworkUserIdRef.current !== currentUser.id) {
        const expectedUserId = currentUser.id;
        const epoch = ownerEpochRef.current;
        initialNetworkUserIdRef.current = expectedUserId;
        storeLoadPromiseRef.current.then(() => {
          if (
            !mountedRef.current ||
            ownerEpochRef.current !== epoch ||
            activeUserIdRef.current !== expectedUserId
          ) {
            return;
          }
          if (hasQueuedEdits()) {
            needsRebaseBeforeSendRef.current = true;
            runSender({ fromUserSave: false });
          } else {
            runRefresh({ userRequested: false });
          }
        });
      }
      return;
    }

    // UserContext has not resolved a user yet (loading, offline, or server issue).
    if (activeUserIdRef.current == null) {
      const owner = readOwner();
      const tokenUserId = cookieUserId();
      if (
        owner != null &&
        isStaffGrade(owner.grade) &&
        tokenUserId != null &&
        tokenUserId === owner.id
      ) {
        ownerEpochRef.current += 1;
        const epoch = ownerEpochRef.current;
        activeUserIdRef.current = owner.id;
        storeLoadPromiseRef.current = loadStoreForUser(owner.id, epoch);
      } else {
        if (!isBrowserOnline() || !isLoadingUser) {
          if (!hasDataRef.current) {
            if (!getCookie(AUTH_REFRESH_COOKIE_NAME)) {
              blockedRef.current = true;
              setStatus('signedOut');
            } else {
              setStatus('empty');
            }
          }
        }
        return;
      }
    }

    if (!isLoadingUser) {
      const epoch = ownerEpochRef.current;
      storeLoadPromiseRef.current.then(() => {
        if (
          !mountedRef.current ||
          ownerEpochRef.current !== epoch ||
          userRef.current != null
        ) {
          return;
        }
        if (!hasDataRef.current) {
          if (!getCookie(AUTH_REFRESH_COOKIE_NAME)) {
            blockedRef.current = true;
            setStatus('signedOut');
          } else {
            setStatus('empty');
          }
          return;
        }
        // Try the network once when the copy is shown without a user so
        // `online` reflects a dead connection right away or recovers.
        if (nullUserProbeEpochRef.current === epoch) return;
        nullUserProbeEpochRef.current = epoch;
        if (hasQueuedEdits()) {
          needsRebaseBeforeSendRef.current = true;
          runSender({ fromUserSave: false, silent: true });
        } else {
          runRefresh({ userRequested: false });
        }
      });
    }
  }, [
    closeCurrentStore,
    denyAccess,
    hasQueuedEdits,
    loadStoreForUser,
    resetSheetData,
    runRefresh,
    runSender,
  ]);

  // Startup: cookie check, tab lock, and full cleanup on unmount.
  useEffect(() => {
    mountedRef.current = true;
    setBrowserOnline(isBrowserOnline());

    if (!getCookie(AUTH_REFRESH_COOKIE_NAME)) {
      blockedRef.current = true;
      setStatus('signedOut');
    } else {
      acquireTabLock().then(({ granted, release }) => {
        if (!mountedRef.current) {
          release();
          return;
        }
        if (!granted) {
          blockedRef.current = true;
          setStatus('busy');
          return;
        }
        lockReleaseRef.current = release;
        lockGrantedRef.current = true;
        reconcileOwnerAndNetwork();
      });
    }

    const timers = activeTimersRef.current;
    return () => {
      mountedRef.current = false;
      ownerEpochRef.current += 1;
      lockGrantedRef.current = false;
      senderRunningRef.current = false;

      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();

      if (lockReleaseRef.current != null) {
        lockReleaseRef.current();
        lockReleaseRef.current = null;
      }
      if (storeRef.current != null) {
        storeRef.current.close();
        storeRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // React to UserContext updates (user load, user switch, sign-in recovery).
  useEffect(() => {
    reconcileOwnerAndNetwork();
  }, [user, userLoading, accessToken, reconcileOwnerAndNetwork]);

  // If a fresh access token arrives after a 401, clear needsSignIn and resume.
  const prevTokenRef = useRef(accessToken);
  useEffect(() => {
    const prev = prevTokenRef.current;
    prevTokenRef.current = accessToken;
    if (
      needsSignIn &&
      accessToken &&
      accessToken !== prev &&
      lockGrantedRef.current &&
      !blockedRef.current
    ) {
      setNeedsSignIn(false);
      if (hasQueuedEdits()) {
        needsRebaseBeforeSendRef.current = true;
        runSender({ fromUserSave: false });
      }
    }
  }, [accessToken, hasQueuedEdits, needsSignIn, runSender]);

  // Network and visibility listeners.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return undefined;
    }

    const onOnline = () => {
      setBrowserOnline(true);
      setConnectionFailed(false);
      if (!lockGrantedRef.current || blockedRef.current) return;
      if (hasQueuedEdits()) {
        needsRebaseBeforeSendRef.current = true;
        runSender({ fromUserSave: false });
      } else {
        runRefresh({ userRequested: false });
      }
    };

    const onOffline = () => {
      setBrowserOnline(false);
      needsRebaseBeforeSendRef.current = true;
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        return;
      }
      if (document.visibilityState !== 'visible') return;
      if (!lockGrantedRef.current || blockedRef.current) return;
      if (!checkSessionCookie()) return;

      const since = hiddenAtRef.current ?? lastRefreshAtRef.current;
      hiddenAtRef.current = null;
      const awayLong = since > 0 && Date.now() - since > VISIBILITY_REFRESH_MS;

      if (hasQueuedEdits()) {
        if (awayLong) needsRebaseBeforeSendRef.current = true;
        runSender({ fromUserSave: false });
      } else if (awayLong && statusRef.current === 'ready') {
        runRefresh({ userRequested: false });
      }
    };

    const onFocus = () => {
      if (!lockGrantedRef.current || blockedRef.current) return;
      checkSessionCookie();
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [checkSessionCookie, hasQueuedEdits, runRefresh, runSender]);

  const queuedCount = useMemo(
    () => Object.values(edits).filter((e) => e.queued === true).length,
    [edits],
  );

  // Retry queued edits every 20s while visible.
  useEffect(() => {
    if (queuedCount === 0 || status !== 'ready' || needsSignIn) {
      return undefined;
    }
    const timer = setInterval(() => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      if (!hasQueuedEdits() || senderRunningRef.current) return;
      runSender({ fromUserSave: false, quietFailures: true });
    }, RESUME_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [hasQueuedEdits, needsSignIn, queuedCount, runSender, status]);

  // Retry refresh every 60s while visible after a connection failure with nothing queued.
  useEffect(() => {
    if (
      !connectionFailed ||
      queuedCount > 0 ||
      needsSignIn ||
      (status !== 'ready' && status !== 'empty')
    ) {
      return undefined;
    }
    const timer = setInterval(() => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      if (!lockGrantedRef.current || blockedRef.current) return;
      if (
        hasQueuedEdits() ||
        senderRunningRef.current ||
        refreshInFlightCountRef.current > 0
      ) {
        return;
      }
      runRefresh({ userRequested: false });
    }, RECONNECT_REFRESH_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [
    connectionFailed,
    hasQueuedEdits,
    needsSignIn,
    queuedCount,
    runRefresh,
    status,
  ]);

  // Guard unload only when IndexedDB persistence failed and edits exist.
  const hasPendingEdits = Object.keys(edits).length > 0;
  useEffect(() => {
    if (!storageFailed || !hasPendingEdits || typeof window === 'undefined') {
      return undefined;
    }
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasPendingEdits, storageFailed]);

  const clearMessage = useCallback(() => {
    setMessage(null);
  }, []);

  const change = useCallback(
    (changes: CellChange[]): CellChange[] => {
      const result = applyChanges(
        editsRef.current,
        pricesByIdRef.current,
        changes,
        ratesRef.current,
      );
      if (result.step != null) {
        updateHistory(pushStep(historyRef.current, result.step));
        commitEdits(result.edits);
      }
      return result.failed;
    },
    [commitEdits, updateHistory],
  );

  const undo = useCallback(() => {
    const result = undoEdits(historyRef.current, editsRef.current);
    if (result == null) return;
    updateHistory(result.history);
    commitEdits(result.edits);
  }, [commitEdits, updateHistory]);

  const redo = useCallback(() => {
    const result = redoEdits(historyRef.current, editsRef.current);
    if (result == null) return;
    updateHistory(result.history);
    commitEdits(result.edits);
  }, [commitEdits, updateHistory]);

  const save = useCallback(() => {
    const prev = editsRef.current;
    let next: SheetEdits | null = null;
    let anyEligible = false;

    for (const [id, edit] of Object.entries(prev)) {
      if (edit.notice != null && BLOCKED_NOTICES.has(edit.notice)) {
        continue;
      }
      anyEligible = true;
      if (edit.queued && edit.notice == null) {
        continue;
      }
      if (next == null) next = { ...prev };
      const queuedEdit: SheetEdit = { ...edit, queued: true };
      if (queuedEdit.notice === 'repriced') {
        delete queuedEdit.notice;
      }
      next[id] = queuedEdit;
    }

    if (!anyEligible) return;
    if (next != null) {
      commitEdits(next);
    }

    if (!senderRunningRef.current) {
      runSender({ fromUserSave: true });
    }
  }, [commitEdits, runSender]);

  const refresh = useCallback(
    async (): Promise<boolean> =>
      (await runRefresh({ userRequested: true })) === 'ok',
    [runRefresh],
  );

  const discardAll = useCallback(() => {
    if (Object.keys(editsRef.current).length === 0) return;
    updateHistory(emptyHistory());
    commitEdits({});
  }, [commitEdits, updateHistory]);

  const discard = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const prev = editsRef.current;
      let next: SheetEdits | null = null;
      const removed: string[] = [];

      for (const id of ids) {
        if (Object.prototype.hasOwnProperty.call(prev, id)) {
          if (next == null) next = { ...prev };
          delete next[id];
          removed.push(id);
        }
      }

      if (next == null) return;
      updateHistory(forgetIds(historyRef.current, removed));
      commitEdits(next);
    },
    [commitEdits, updateHistory],
  );

  const keepMine = useCallback(
    (id: string) => {
      const prev = editsRef.current;
      const edit = prev[id];
      const price = pricesByIdRef.current.get(id);
      if (edit == null || price == null) return;

      const resolved = keepMineEdit(edit, price, ratesRef.current);
      const next: SheetEdits = { ...prev };
      if (resolved == null) {
        delete next[id];
      } else {
        next[id] = resolved;
      }
      updateHistory(forgetIds(historyRef.current, [id]));
      commitEdits(next);
    },
    [commitEdits, updateHistory],
  );

  const keepTheirs = useCallback(
    (id: string) => {
      const prev = editsRef.current;
      if (!Object.prototype.hasOwnProperty.call(prev, id)) return;
      const next: SheetEdits = { ...prev };
      delete next[id];
      updateHistory(forgetIds(historyRef.current, [id]));
      commitEdits(next);
    },
    [commitEdits, updateHistory],
  );

  const pricesById = useMemo(
    () => new Map(prices.map((p) => [p.id, p])),
    [prices],
  );

  const categories = useMemo(
    () =>
      contextCategories.length > 0 ? contextCategories : snapshotCategories,
    [contextCategories, snapshotCategories],
  );

  const online = browserOnline && !connectionFailed;

  return {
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
    canUndo: historyFlags.canUndo,
    canRedo: historyFlags.canRedo,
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
  };
}
