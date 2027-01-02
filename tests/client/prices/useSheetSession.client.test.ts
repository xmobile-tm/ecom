// @vitest-environment jsdom

import { baseOf, SHEET_SERVER_ERROR } from '@/lib/priceSheetSave';
import { keepOfflineCopy } from '@/pages/admin/prices/sheet/offlineCopy';
import {
  clearSheetData,
  openStore,
  readOwner,
  writeOwner,
  type SheetSnapshot,
  type SheetStore,
} from '@/pages/admin/prices/sheet/store';
import type {
  SheetEdits,
  SheetPrice,
  SheetRate,
} from '@/pages/admin/prices/sheet/types';
import {
  cookieUserId,
  useSheetSession,
} from '@/pages/admin/prices/sheet/useSheetSession';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { AUTH_REFRESH_COOKIE_NAME } from '@/pages/lib/constants';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useStalePrices } from '@/pages/lib/StalePricesContext';
import type { ExtendedCategory } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: vi.fn(),
}));
vi.mock('@/pages/lib/StalePricesContext', () => ({ useStalePrices: vi.fn() }));
vi.mock('@/pages/lib/fetch', () => ({ useFetchWithCreds: vi.fn() }));
vi.mock('@/pages/admin/prices/sheet/store', () => ({
  openStore: vi.fn(),
  readOwner: vi.fn(),
  writeOwner: vi.fn(),
  clearSheetData: vi.fn(),
}));
vi.mock('@/pages/admin/prices/sheet/offlineCopy', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/pages/admin/prices/sheet/offlineCopy')
    >();
  return {
    ...actual,
    keepOfflineCopy: vi.fn().mockResolvedValue(undefined),
  };
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makePrice(
  id: string,
  overrides: Partial<SheetPrice> = {},
): SheetPrice {
  return {
    id,
    name: `Item ${id}`,
    price: '10',
    priceInTmt: '200',
    displayPriceTmt: '200',
    salePriceTmt: null,
    categoryId: 'cat-1',
    productId: null,
    dollarRateId: 1,
    outOfStockAt: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    priceCheckedAt: new Date('2026-01-01T00:00:00Z'),
    product: null,
    ...overrides,
  };
}

const rawRates = [
  { id: 1, name: 'Manat', rate: 20, currency: 'TMT', isDefault: true },
  { id: 2, name: 'Bazar', rate: 25, currency: 'TMT', isDefault: false },
  { id: 3, name: 'Dirham', rate: 3.67, currency: 'AED', isDefault: false },
];

const tmtRates: SheetRate[] = [
  { id: 1, name: 'Manat', rate: 20, isDefault: true },
  { id: 2, name: 'Bazar', rate: 25, isDefault: false },
];

const sampleCategories: ExtendedCategory[] = [
  {
    id: 'cat-1',
    name: 'Phones',
    slug: 'phones',
    imgUrl: null,
    popular: false,
    sortOrder: 0,
    deletedAt: null,
    predecessorId: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    successorCategories: [],
  },
];

interface MockStoreHandle {
  store: SheetStore;
  loadSnapshot: ReturnType<typeof vi.fn>;
  saveSnapshot: ReturnType<typeof vi.fn>;
  loadEdits: ReturnType<typeof vi.fn>;
  saveEdits: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

function makeMockStore(
  snapshot: SheetSnapshot | null = null,
  edits: SheetEdits = {},
): MockStoreHandle {
  const loadSnapshot = vi.fn().mockResolvedValue(snapshot);
  const saveSnapshot = vi.fn().mockResolvedValue(undefined);
  const loadEdits = vi.fn().mockResolvedValue(edits);
  const saveEdits = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn();
  return {
    store: { loadSnapshot, saveSnapshot, loadEdits, saveEdits, close },
    loadSnapshot,
    saveSnapshot,
    loadEdits,
    saveEdits,
    close,
  };
}

function toBase64Url(value: string): string {
  return btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function makeRefreshJwt(userId: string, grade = 'ADMIN'): string {
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = toBase64Url(JSON.stringify({ userId, grade }));
  return `${header}.${payload}.sig`;
}

function setRefreshCookie(presentOrUserId: boolean | string, grade = 'ADMIN') {
  if (presentOrUserId === false) {
    document.cookie = `${AUTH_REFRESH_COOKIE_NAME}=; path=/; max-age=0`;
  } else {
    const userId = presentOrUserId === true ? 'u1' : presentOrUserId;
    document.cookie = `${AUTH_REFRESH_COOKIE_NAME}=${makeRefreshJwt(userId, grade)}; path=/`;
  }
}

function setNavigatorOnline(value: boolean) {
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    value,
  });
}

function setVisibilityState(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
}

describe('useSheetSession', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let staleRefreshMock: ReturnType<typeof vi.fn>;
  let setUserMock: ReturnType<typeof vi.fn>;
  let setAccessTokenMock: ReturnType<typeof vi.fn>;
  let storesByUser: Record<string, MockStoreHandle>;
  let lockRequestMock: ReturnType<typeof vi.fn>;
  let lockReleased: boolean;

  beforeEach(() => {
    vi.clearAllMocks();
    setRefreshCookie(true);
    setNavigatorOnline(true);
    setVisibilityState('visible');

    fetchMock = vi.fn();
    staleRefreshMock = vi.fn();
    setUserMock = vi.fn();
    setAccessTokenMock = vi.fn();
    storesByUser = {
      u1: makeMockStore(),
      u2: makeMockStore(),
    };
    lockReleased = false;

    lockRequestMock = vi.fn(
      (
        _name: string,
        _opts: { ifAvailable?: boolean },
        cb: (lock: { name: string } | null) => Promise<void> | void,
      ) => {
        const result = cb({ name: 'price-sheet' });
        return Promise.resolve(result).then(() => {
          lockReleased = true;
        });
      },
    );
    Object.defineProperty(window.navigator, 'locks', {
      configurable: true,
      value: { request: lockRequestMock },
    });

    vi.mocked(readOwner).mockReturnValue(null);
    vi.mocked(clearSheetData).mockResolvedValue(undefined);
    vi.mocked(openStore).mockImplementation(async (userId: string) => {
      if (!storesByUser[userId]) {
        storesByUser[userId] = makeMockStore();
      }
      return storesByUser[userId].store;
    });

    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u1', grade: 'ADMIN' } as never,
      setUser: setUserMock as never,
      accessToken: 'tok-1',
      setAccessToken: setAccessTokenMock as never,
      isLoading: false,
    });
    vi.mocked(useCategoryContext).mockReturnValue({
      categories: sampleCategories,
      setCategories: vi.fn(),
      setSelectedCategoryId: vi.fn(),
    });
    vi.mocked(useStalePrices).mockReturnValue({
      staleByProductId: {},
      staleCount: 0,
      refresh: staleRefreshMock as () => void,
    });
    vi.mocked(useFetchWithCreds).mockReturnValue(fetchMock as never);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function mockStandardGets(
    prices: SheetPrice[] = [makePrice('p1'), makePrice('p2')],
    rates = rawRates,
  ) {
    fetchMock.mockImplementation(async ({ path, method }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: prices };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rates };
      }
      return {
        success: true,
        data: { saved: [], conflicts: [], missing: [], saleInvalid: [] },
      };
    });
  }

  it('returns signedOut without opening store when refresh cookie is missing', async () => {
    setRefreshCookie(false);

    const { result } = renderHook(() => useSheetSession());

    await waitFor(() => expect(result.current.status).toBe('signedOut'));
    expect(openStore).not.toHaveBeenCalled();
    expect(lockRequestMock).not.toHaveBeenCalled();
  });

  it('returns busy without opening store when tab lock is unavailable', async () => {
    lockRequestMock.mockImplementation(
      (
        _name: string,
        _opts: { ifAvailable?: boolean },
        cb: (lock: null) => void,
      ) => {
        cb(null);
        return Promise.resolve();
      },
    );

    const { result } = renderHook(() => useSheetSession());

    await waitFor(() => expect(result.current.status).toBe('busy'));
    expect(openStore).not.toHaveBeenCalled();
  });

  it('clears sheet data and returns denied for non-staff user', async () => {
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'c1', grade: 'USER' } as never,
      setUser: setUserMock as never,
      accessToken: 'tok-c',
      setAccessToken: setAccessTokenMock as never,
      isLoading: false,
    });

    const { result } = renderHook(() => useSheetSession());

    await waitFor(() => expect(result.current.status).toBe('denied'));
    expect(clearSheetData).toHaveBeenCalledTimes(1);
    expect(openStore).not.toHaveBeenCalled();
  });

  it('returns empty when offline with no cached copy', async () => {
    setNavigatorOnline(false);
    vi.mocked(useUserContext).mockReturnValue({
      user: undefined,
      setUser: setUserMock as never,
      accessToken: '',
      setAccessToken: setAccessTokenMock as never,
      isLoading: false,
    });

    const { result } = renderHook(() => useSheetSession());

    await waitFor(() => expect(result.current.status).toBe('empty'));
    expect(result.current.online).toBe(false);
  });

  it('starts instantly from local copy before network finishes, then refreshes behind it', async () => {
    const cachedPrice = makePrice('p1', { name: 'Cached Phone', price: '10' });
    const freshPrice = makePrice('p1', { name: 'Fresh Phone', price: '10' });
    const cachedEdit: SheetEdits = {
      p1: {
        id: 'p1',
        base: baseOf(cachedPrice),
        patch: { isOutOfStock: true },
      },
    };
    const snapshot: SheetSnapshot = {
      prices: [cachedPrice],
      rates: tmtRates,
      categories: sampleCategories,
      savedAt: 1_700_000_000_000,
    };

    vi.mocked(readOwner).mockReturnValue({ id: 'u1', grade: 'ADMIN' });
    storesByUser.u1 = makeMockStore(snapshot, cachedEdit);
    vi.mocked(useCategoryContext).mockReturnValue({
      categories: [],
      setCategories: vi.fn(),
      setSelectedCategoryId: vi.fn(),
    });
    // UserContext is still loading when the sheet mounts.
    vi.mocked(useUserContext).mockReturnValue({
      user: undefined,
      setUser: setUserMock as never,
      accessToken: '',
      setAccessToken: setAccessTokenMock as never,
      isLoading: true,
    });

    const pricesDeferred = deferred<{ success: boolean; data: SheetPrice[] }>();
    fetchMock.mockImplementation(async ({ path }) => {
      if (path === '/api/prices') return pricesDeferred.promise;
      if (path === '/api/prices/rate') return { success: true, data: rawRates };
      return { success: true };
    });

    const { result, rerender } = renderHook(() => useSheetSession());

    // Ready immediately from IndexedDB before UserContext or fetch completes.
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.prices[0].name).toBe('Cached Phone');
    expect(result.current.categories).toEqual(sampleCategories);
    expect(result.current.edits.p1?.patch.isOutOfStock).toBe(true);
    expect(result.current.savedAt).toBe(1_700_000_000_000);
    expect(fetchMock).not.toHaveBeenCalled();

    // UserContext finishes loading the same user.
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u1', grade: 'ADMIN' } as never,
      setUser: setUserMock as never,
      accessToken: 'tok-1',
      setAccessToken: setAccessTokenMock as never,
      isLoading: false,
    });
    rerender();

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.objectContaining({ path: '/api/prices', method: 'GET' }),
      ),
    );

    await act(async () => {
      pricesDeferred.resolve({ success: true, data: [freshPrice] });
    });

    await waitFor(() =>
      expect(result.current.prices[0].name).toBe('Fresh Phone'),
    );
    // Only TMT rates are kept (AED filtered out).
    expect(result.current.rates).toEqual(tmtRates);
    expect(result.current.edits.p1?.patch.isOutOfStock).toBe(true);
    expect(keepOfflineCopy).toHaveBeenCalledTimes(1);
    expect(writeOwner).toHaveBeenCalledWith({ id: 'u1', grade: 'ADMIN' });
  });

  it('switches stores when UserContext resolves to a different staff user and never sends prior user edits', async () => {
    const u1Price = makePrice('p1', { name: 'U1 Phone' });
    const u2Price = makePrice('p2', { name: 'U2 Phone' });
    const u1QueuedEdits: SheetEdits = {
      p1: {
        id: 'p1',
        base: baseOf(u1Price),
        patch: { name: 'U1 Secret Edit' },
        queued: true,
      },
    };

    vi.mocked(readOwner).mockReturnValue({ id: 'u1', grade: 'ADMIN' });
    storesByUser.u1 = makeMockStore(
      {
        prices: [u1Price],
        rates: tmtRates,
        categories: sampleCategories,
        savedAt: 1000,
      },
      u1QueuedEdits,
    );
    storesByUser.u2 = makeMockStore(
      {
        prices: [u2Price],
        rates: tmtRates,
        categories: sampleCategories,
        savedAt: 2000,
      },
      {},
    );

    vi.mocked(useUserContext).mockReturnValue({
      user: undefined,
      setUser: setUserMock as never,
      accessToken: '',
      setAccessToken: setAccessTokenMock as never,
      isLoading: true,
    });
    mockStandardGets([u2Price]);

    const { result, rerender } = renderHook(() => useSheetSession());

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.edits.p1?.patch.name).toBe('U1 Secret Edit');

    // Different user signs in.
    setRefreshCookie('u2', 'SUPERUSER');
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u2', grade: 'SUPERUSER' } as never,
      setUser: setUserMock as never,
      accessToken: 'tok-2',
      setAccessToken: setAccessTokenMock as never,
      isLoading: false,
    });
    rerender();

    await waitFor(() => {
      expect(result.current.status).toBe('ready');
      expect(result.current.prices.map((p) => p.id)).toEqual(['p2']);
    });

    expect(storesByUser.u1.close).toHaveBeenCalledTimes(1);
    expect(storesByUser.u1.saveEdits).not.toHaveBeenCalled();
    expect(openStore).toHaveBeenCalledWith('u2');
    expect(writeOwner).toHaveBeenCalledWith({ id: 'u2', grade: 'SUPERUSER' });
    expect(result.current.edits).toEqual({});
    // Must never POST u1's queued edits as u2.
    expect(
      fetchMock.mock.calls.some(
        ([{ path, method }]) =>
          path === '/api/prices/sheet' && method === 'POST',
      ),
    ).toBe(false);
  });

  it('posts straight away in chunks when online and freshly loaded, saving snapshot and refreshing stale prices once', async () => {
    // 26 rows -> 2 chunks (25 + 1).
    const allPrices = Array.from({ length: 26 }, (_, i) =>
      makePrice(`p${i + 1}`, { name: `Phone ${i + 1}` }),
    );
    const postedChunks: number[] = [];

    fetchMock.mockImplementation(async ({ path, method, body }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: allPrices };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        postedChunks.push(body.edits.length);
        const saved = body.edits.map(
          (item: { id: string; patch: { name?: string } }) => {
            const orig = allPrices.find((p) => p.id === item.id)!;
            return { ...orig, name: item.patch.name ?? orig.name };
          },
        );
        return {
          success: true,
          data: { saved, conflicts: [], missing: [], saleInvalid: [] },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    const getsBeforeSave = fetchMock.mock.calls.filter(
      ([{ method }]) => method === 'GET',
    ).length;
    const snapshotsBeforeSave = storesByUser.u1.saveSnapshot.mock.calls.length;

    act(() => {
      const failed = result.current.change(
        allPrices.map((p, idx) => ({
          id: p.id,
          field: 'name',
          value: `Renamed ${idx + 1}`,
        })),
      );
      expect(failed).toEqual([]);
    });

    act(() => {
      result.current.save();
    });

    await waitFor(() => {
      expect(result.current.saving).toBeNull();
      expect(result.current.message).toEqual({ key: 'saved', count: 26 });
    });

    // No extra GET before POST when online & freshly loaded.
    const getsAfterSave = fetchMock.mock.calls.filter(
      ([{ method }]) => method === 'GET',
    ).length;
    expect(getsAfterSave).toBe(getsBeforeSave);
    expect(postedChunks).toEqual([25, 1]);
    // Snapshot stored once at the end, not per chunk.
    expect(storesByUser.u1.saveSnapshot.mock.calls.length).toBe(
      snapshotsBeforeSave + 1,
    );
    expect(staleRefreshMock).toHaveBeenCalledTimes(1);
    expect(result.current.edits).toEqual({});
    expect(result.current.pricesById.get('p1')?.name).toBe('Renamed 1');
    expect(result.current.pricesById.get('p26')?.name).toBe('Renamed 26');
  });

  it('handles partial save results (saved, conflicts, missing, saleInvalid) and conflict resolution', async () => {
    const p1 = makePrice('p1', { name: 'One', price: '10', priceInTmt: '200' });
    const p2 = makePrice('p2', { name: 'Two', price: '20', priceInTmt: '400' });
    const p3 = makePrice('p3', {
      name: 'Three',
      price: '30',
      priceInTmt: '600',
    });
    const p4 = makePrice('p4', {
      name: 'Four',
      price: '40',
      priceInTmt: '800',
    });
    const serverP2 = makePrice('p2', {
      name: 'Server Two',
      price: '25',
      priceInTmt: '500',
      displayPriceTmt: '500',
    });

    let savedOnce = false;
    fetchMock.mockImplementation(async ({ path, method }) => {
      if (path === '/api/prices' && method === 'GET') {
        return {
          success: true,
          data: savedOnce
            ? [{ ...p1, name: 'One Updated' }, serverP2, p4]
            : [p1, p2, p3, p4],
        };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        savedOnce = true;
        return {
          success: true,
          data: {
            saved: [{ ...p1, name: 'One Updated' }],
            conflicts: [serverP2],
            missing: ['p3'],
            saleInvalid: ['p4'],
          },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    act(() => {
      result.current.change([
        { id: 'p1', field: 'name', value: 'One Updated' },
        { id: 'p2', field: 'name', value: 'My Two' },
        { id: 'p3', field: 'name', value: 'Ghost' },
        { id: 'p4', field: 'sale', value: 999 },
      ]);
    });

    act(() => {
      result.current.save();
    });

    await waitFor(() =>
      expect(result.current.message).toEqual({
        key: 'needsAttention',
        count: 3,
      }),
    );

    expect(result.current.edits.p1).toBeUndefined();
    expect(result.current.pricesById.get('p1')?.name).toBe('One Updated');
    // Conflict row in prices is replaced with the server's latest row.
    expect(result.current.pricesById.get('p2')?.name).toBe('Server Two');
    expect(result.current.edits.p2?.notice).toBe('conflict');
    expect(result.current.edits.p2?.theirs?.name).toBe('Server Two');
    expect(result.current.edits.p3?.notice).toBe('missing');
    expect(result.current.edits.p4?.notice).toBe('saleInvalid');
    expect(result.current.queuedCount).toBe(0);

    // Pressing save again skips conflict/missing/saleInvalid edits.
    const postsBefore = fetchMock.mock.calls.filter(
      ([{ method }]) => method === 'POST',
    ).length;
    act(() => {
      result.current.save();
    });
    expect(
      fetchMock.mock.calls.filter(([{ method }]) => method === 'POST').length,
    ).toBe(postsBefore);

    // keepMine rebases p2 onto the server row and clears conflict notice.
    act(() => {
      result.current.keepMine('p2');
    });
    expect(result.current.edits.p2?.notice).toBeUndefined();
    expect(result.current.edits.p2?.base.name).toBe('Server Two');
    expect(result.current.edits.p2?.patch.name).toBe('My Two');

    // discard removes p3, keepTheirs removes p4.
    act(() => {
      result.current.discard(['p3']);
      result.current.keepTheirs('p4');
    });
    expect(result.current.edits.p3).toBeUndefined();
    expect(result.current.edits.p4).toBeUndefined();
  });

  it('queues edits on lost connection, then resumes with refresh + rebase before posting', async () => {
    const p1 = makePrice('p1', { name: 'Phone 1', price: '10' });
    const p2 = makePrice('p2', { name: 'Phone 2', price: '20' });
    let failPost = true;
    let serverPrices = [p1, p2];
    const callOrder: string[] = [];

    fetchMock.mockImplementation(async ({ path, method, body }) => {
      callOrder.push(`${method} ${path}`);
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: serverPrices };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        if (failPost) {
          throw new Error('Network down');
        }
        const saved = body.edits.map(
          (item: { id: string; patch: { name?: string } }) => ({
            ...serverPrices.find((p) => p.id === item.id)!,
            name: item.patch.name ?? 'saved',
          }),
        );
        return {
          success: true,
          data: { saved, conflicts: [], missing: [], saleInvalid: [] },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    act(() => {
      result.current.change([
        { id: 'p1', field: 'name', value: 'My Phone 1' },
        { id: 'p2', field: 'name', value: 'My Phone 2' },
      ]);
    });

    act(() => {
      result.current.save();
    });

    await waitFor(() =>
      expect(result.current.message).toEqual({ key: 'queued' }),
    );
    expect(result.current.online).toBe(false);
    expect(result.current.queuedCount).toBe(2);

    // While offline, someone else changed p2 on the server.
    failPost = false;
    serverPrices = [p1, makePrice('p2', { name: 'Other Admin Phone 2' })];
    callOrder.length = 0;

    // Connection returns -> must refresh first, rebase (p2 becomes conflict),
    // and only POST p1.
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => expect(result.current.queuedCount).toBe(0));
    expect(result.current.online).toBe(true);
    expect(callOrder[0]).toBe('GET /api/prices');
    expect(callOrder.indexOf('POST /api/prices/sheet')).toBeGreaterThan(
      callOrder.indexOf('GET /api/prices'),
    );
    // Only p1 was posted; p2 was un-queued as a conflict during rebase.
    const lastPost = fetchMock.mock.calls
      .filter(([{ method }]) => method === 'POST')
      .at(-1)![0];
    expect(lastPost.body.edits.map((e: { id: string }) => e.id)).toEqual([
      'p1',
    ]);
    expect(result.current.edits.p1).toBeUndefined();
    expect(result.current.edits.p2?.notice).toBe('conflict');
    expect(result.current.message).toEqual({ key: 'saved', count: 1 });
  });

  it('recovers accessToken via GET /api/user when page was opened offline and later comes online', async () => {
    const p1 = makePrice('p1', { name: 'Offline Phone' });
    setNavigatorOnline(false);
    vi.mocked(readOwner).mockReturnValue({ id: 'u1', grade: 'ADMIN' });
    storesByUser.u1 = makeMockStore({
      prices: [p1],
      rates: tmtRates,
      categories: sampleCategories,
      savedAt: 5000,
    });
    vi.mocked(useUserContext).mockReturnValue({
      user: undefined,
      setUser: setUserMock as never,
      accessToken: '',
      setAccessToken: setAccessTokenMock as never,
      isLoading: false,
    });

    const globalFetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      json: async () => ({
        success: true,
        data: {
          accessToken: 'recovered-tok',
          user: { id: 'u1', grade: 'ADMIN' },
        },
      }),
    } as Response);

    fetchMock.mockImplementation(async ({ path, method, accessToken }) => {
      if (path === '/api/prices' && method === 'GET') {
        expect(accessToken).toBe('recovered-tok');
        return { success: true, data: [p1] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        expect(accessToken).toBe('recovered-tok');
        return {
          success: true,
          data: {
            saved: [{ ...p1, name: 'Online Phone' }],
            conflicts: [],
            missing: [],
            saleInvalid: [],
          },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    act(() => {
      result.current.change([
        { id: 'p1', field: 'name', value: 'Online Phone' },
      ]);
    });
    act(() => {
      result.current.save();
    });
    expect(result.current.queuedCount).toBe(1);
    expect(result.current.message).toEqual({ key: 'queued' });

    setNavigatorOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() =>
      expect(result.current.message).toEqual({ key: 'saved', count: 1 }),
    );
    expect(globalFetchSpy).toHaveBeenCalledWith(
      '/api/user',
      expect.objectContaining({ method: 'GET', credentials: 'include' }),
    );
    expect(setAccessTokenMock).toHaveBeenCalledWith('recovered-tok');
    expect(setUserMock).toHaveBeenCalledWith({ id: 'u1', grade: 'ADMIN' });
    expect(result.current.queuedCount).toBe(0);
  });

  it('treats a 30s request timeout as connection trouble and keeps edits queued', async () => {
    vi.useFakeTimers();
    const p1 = makePrice('p1');
    const hangingPost = deferred<unknown>();

    fetchMock.mockImplementation(({ path, method }) => {
      if (path === '/api/prices' && method === 'GET') {
        return Promise.resolve({ success: true, data: [p1] });
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return Promise.resolve({ success: true, data: rawRates });
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        return hangingPost.promise;
      }
      return Promise.resolve({ success: true });
    });

    const { result } = renderHook(() => useSheetSession());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe('ready');

    act(() => {
      result.current.change([{ id: 'p1', field: 'name', value: 'Slow Save' }]);
    });
    act(() => {
      result.current.save();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });

    expect(result.current.online).toBe(false);
    expect(result.current.queuedCount).toBe(1);
    expect(result.current.message).toEqual({ key: 'queued' });
    expect(result.current.saving).toBeNull();
  });

  it('sets needsSignIn and keeps queued on 401 Unauthorized, and un-queues chunk on other failures', async () => {
    const p1 = makePrice('p1');
    let postResponse: { success: boolean; message: string } = {
      success: false,
      message: 'Unauthorized',
    };

    fetchMock.mockImplementation(async ({ path, method }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: [p1] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        return postResponse;
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    act(() => {
      result.current.change([{ id: 'p1', field: 'name', value: 'Auth Test' }]);
    });
    act(() => {
      result.current.save();
    });

    await waitFor(() => expect(result.current.needsSignIn).toBe(true));
    expect(result.current.queuedCount).toBe(1);
    expect(result.current.online).toBe(true);

    // Now simulate a non-Unauthorized server error -> un-queues chunk + saveFailed.
    postResponse = { success: false, message: 'Validation failed' };
    act(() => {
      result.current.save();
    });

    await waitFor(() =>
      expect(result.current.message).toEqual({ key: 'saveFailed' }),
    );
    expect(result.current.queuedCount).toBe(0);
    expect(result.current.edits.p1?.patch.name).toBe('Auth Test');
  });

  it('drops a stale prices answer when a save runs while refresh is in flight and reads again', async () => {
    const initial = makePrice('p1', { name: 'Initial' });
    const afterSave = makePrice('p1', { name: 'Saved Name' });
    const staleRefreshDeferred = deferred<{
      success: boolean;
      data: SheetPrice[];
    }>();
    let getPricesCalls = 0;

    fetchMock.mockImplementation(async ({ path, method }) => {
      if (path === '/api/prices' && method === 'GET') {
        getPricesCalls += 1;
        if (getPricesCalls === 1) return { success: true, data: [initial] };
        if (getPricesCalls === 2) return staleRefreshDeferred.promise;
        return { success: true, data: [afterSave] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        return {
          success: true,
          data: {
            saved: [afterSave],
            conflicts: [],
            missing: [],
            saleInvalid: [],
          },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    // Start a refresh whose GET /api/prices stays in flight.
    let refreshPromise!: Promise<boolean>;
    act(() => {
      refreshPromise = result.current.refresh();
    });
    await waitFor(() => expect(getPricesCalls).toBe(2));

    // Edit and save while refresh #2 is still in flight.
    act(() => {
      result.current.change([{ id: 'p1', field: 'name', value: 'Saved Name' }]);
    });
    act(() => {
      result.current.save();
    });
    await waitFor(() =>
      expect(result.current.pricesById.get('p1')?.name).toBe('Saved Name'),
    );

    // Resolve the stale GET with old data -> must be ignored and re-fetched.
    await act(async () => {
      staleRefreshDeferred.resolve({ success: true, data: [initial] });
      const ok = await refreshPromise;
      expect(ok).toBe(true);
    });

    expect(getPricesCalls).toBe(3);
    expect(result.current.pricesById.get('p1')?.name).toBe('Saved Name');
    expect(result.current.edits).toEqual({});
  });

  it('preserves edits made while a save runs and picks up a save() called mid-run', async () => {
    const p1 = makePrice('p1', { name: 'Orig 1', price: '10' });
    const p2 = makePrice('p2', { name: 'Orig 2', price: '20' });
    const firstPost = deferred<{
      success: boolean;
      data: {
        saved: SheetPrice[];
        conflicts: SheetPrice[];
        missing: string[];
        saleInvalid: string[];
      };
    }>();
    let postCount = 0;

    fetchMock.mockImplementation(async ({ path, method, body }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: [p1, p2] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        postCount += 1;
        if (postCount === 1) return firstPost.promise;
        const saved = body.edits.map(
          (item: { id: string; patch: { name?: string } }) => ({
            ...p2,
            id: item.id,
            name: item.patch.name ?? p2.name,
          }),
        );
        return {
          success: true,
          data: { saved, conflicts: [], missing: [], saleInvalid: [] },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    act(() => {
      result.current.change([{ id: 'p1', field: 'name', value: 'First Edit' }]);
    });
    act(() => {
      result.current.save();
    });
    await waitFor(() => expect(postCount).toBe(1));

    // While chunk 1 is in flight: edit p1 again (without saving p1) and edit p2 + save().
    act(() => {
      result.current.change([
        { id: 'p1', field: 'name', value: 'Second Edit' },
      ]);
      // Queue p2 only by saving after p2 edit? Note save() queues all eligible edits;
      // verify p1's un-saved diff stays when not re-saved, then test mid-run save on p2.
    });

    await act(async () => {
      firstPost.resolve({
        success: true,
        data: {
          saved: [{ ...p1, name: 'First Edit' }],
          conflicts: [],
          missing: [],
          saleInvalid: [],
        },
      });
    });

    await waitFor(() => expect(result.current.saving).toBeNull());
    // p1 was updated to 'First Edit' in prices, and 'Second Edit' remains as an unsaved edit with new base.
    expect(result.current.pricesById.get('p1')?.name).toBe('First Edit');
    expect(result.current.edits.p1?.base.name).toBe('First Edit');
    expect(result.current.edits.p1?.patch.name).toBe('Second Edit');
    expect(result.current.edits.p1?.queued).toBeUndefined();

    // Now test save() called while a run is active: it gets picked up right after.
    const secondRunFirstPost = deferred<{
      success: boolean;
      data: {
        saved: SheetPrice[];
        conflicts: SheetPrice[];
        missing: string[];
        saleInvalid: string[];
      };
    }>();
    const postedIds: string[][] = [];
    let run2Calls = 0;

    fetchMock.mockImplementation(async ({ path, method, body }) => {
      if (path === '/api/prices/sheet' && method === 'POST') {
        run2Calls += 1;
        postedIds.push(body.edits.map((e: { id: string }) => e.id));
        if (run2Calls === 1) return secondRunFirstPost.promise;
        return {
          success: true,
          data: {
            saved: [{ ...p2, name: 'Mid-Run P2' }],
            conflicts: [],
            missing: [],
            saleInvalid: [],
          },
        };
      }
      return { success: true };
    });

    act(() => {
      result.current.save(); // starts sending p1 ('Second Edit')
    });
    await waitFor(() => expect(run2Calls).toBe(1));

    // Edit p2 and press save() while p1's POST is still in flight.
    act(() => {
      result.current.change([{ id: 'p2', field: 'name', value: 'Mid-Run P2' }]);
    });
    act(() => {
      result.current.save();
    });
    expect(run2Calls).toBe(1); // Only one sender at a time.

    await act(async () => {
      secondRunFirstPost.resolve({
        success: true,
        data: {
          saved: [{ ...p1, name: 'Second Edit' }],
          conflicts: [],
          missing: [],
          saleInvalid: [],
        },
      });
    });

    await waitFor(() => expect(run2Calls).toBe(2));
    await waitFor(() => expect(result.current.saving).toBeNull());
    expect(postedIds).toEqual([['p1'], ['p2']]);
    expect(result.current.edits).toEqual({});
    expect(result.current.pricesById.get('p2')?.name).toBe('Mid-Run P2');
  });

  it('forgets saved ids from undo history so undo after save does not revert saved rows', async () => {
    const p1 = makePrice('p1', { name: 'Alpha' });
    const p2 = makePrice('p2', { name: 'Beta' });
    let allowSaveP2 = false;

    fetchMock.mockImplementation(async ({ path, method }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: [p1, p2] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        return {
          success: true,
          data: {
            saved: allowSaveP2
              ? [{ ...p1, name: 'Alpha 2' }]
              : [{ ...p1, name: 'Alpha 1' }],
            conflicts: [],
            missing: [],
            saleInvalid: [],
          },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    // Edit p1, then save p1 -> p1's undo step is forgotten.
    act(() => {
      result.current.change([{ id: 'p1', field: 'name', value: 'Alpha 1' }]);
    });
    expect(result.current.canUndo).toBe(true);

    act(() => {
      result.current.save();
    });
    await waitFor(() => expect(result.current.edits).toEqual({}));
    expect(result.current.canUndo).toBe(false);

    // Edit p1 again and p2 -> undo reverts p2, then reverts p1 back to saved 'Alpha 1' (not 'Alpha').
    allowSaveP2 = true;
    act(() => {
      result.current.change([{ id: 'p1', field: 'name', value: 'Alpha 2' }]);
    });
    act(() => {
      result.current.change([{ id: 'p2', field: 'name', value: 'Beta 1' }]);
    });

    act(() => {
      result.current.undo();
    });
    expect(result.current.edits.p2).toBeUndefined();
    expect(result.current.edits.p1?.patch.name).toBe('Alpha 2');

    act(() => {
      result.current.undo();
    });
    expect(result.current.edits.p1).toBeUndefined();
    expect(result.current.pricesById.get('p1')?.name).toBe('Alpha 1');
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);

    act(() => {
      result.current.redo();
    });
    expect(result.current.edits.p1?.patch.name).toBe('Alpha 2');
  });

  it('sets storageFailed and adds a beforeunload guard only while edits are pending', async () => {
    mockStandardGets([makePrice('p1')]);
    storesByUser.u1.saveEdits.mockRejectedValueOnce(new Error('Quota'));

    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    expect(addSpy.mock.calls.some(([event]) => event === 'beforeunload')).toBe(
      false,
    );

    act(() => {
      result.current.change([{ id: 'p1', field: 'name', value: 'Unsaved' }]);
    });

    await waitFor(() => expect(result.current.storageFailed).toBe(true));
    expect(addSpy.mock.calls.some(([event]) => event === 'beforeunload')).toBe(
      true,
    );

    act(() => {
      result.current.discardAll();
    });

    await waitFor(() =>
      expect(
        removeSpy.mock.calls.some(([event]) => event === 'beforeunload'),
      ).toBe(true),
    );
  });

  it('refreshes when tab becomes visible after more than 5 minutes and cleans up on unmount', async () => {
    vi.useFakeTimers();
    mockStandardGets([makePrice('p1')]);

    const { result, unmount } = renderHook(() => useSheetSession());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe('ready');

    const getsBefore = fetchMock.mock.calls.filter(
      ([{ path, method }]) => path === '/api/prices' && method === 'GET',
    ).length;

    setVisibilityState('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 1000);
    });

    setVisibilityState('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
    });

    const getsAfter = fetchMock.mock.calls.filter(
      ([{ path, method }]) => path === '/api/prices' && method === 'GET',
    ).length;
    expect(getsAfter).toBe(getsBefore + 1);

    unmount();
    expect(storesByUser.u1.close).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(lockReleased).toBe(true);
  });

  it('uses a rotated access token from ref and retries queued edits every 20s only while visible', async () => {
    vi.useFakeTimers();
    const p1 = makePrice('p1', { name: 'Retry Phone' });
    let failPost = true;
    const seenPostTokens: string[] = [];

    fetchMock.mockImplementation(async ({ path, method, accessToken }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: [p1] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        seenPostTokens.push(accessToken);
        if (failPost) throw new Error('Offline blip');
        return {
          success: true,
          data: {
            saved: [{ ...p1, name: 'Retried' }],
            conflicts: [],
            missing: [],
            saleInvalid: [],
          },
        };
      }
      return { success: true };
    });

    const { result, rerender } = renderHook(() => useSheetSession());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe('ready');

    const getsAfterInit = fetchMock.mock.calls.filter(
      ([{ path, method }]) => path === '/api/prices' && method === 'GET',
    ).length;

    // Rotate token -> must not trigger a reload.
    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u1', grade: 'ADMIN' } as never,
      setUser: setUserMock as never,
      accessToken: 'tok-rotated',
      setAccessToken: setAccessTokenMock as never,
      isLoading: false,
    });
    rerender();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(
      fetchMock.mock.calls.filter(
        ([{ path, method }]) => path === '/api/prices' && method === 'GET',
      ).length,
    ).toBe(getsAfterInit);

    // Edit & save fails -> queued.
    act(() => {
      result.current.change([{ id: 'p1', field: 'name', value: 'Retried' }]);
    });
    act(() => {
      result.current.save();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.queuedCount).toBe(1);
    expect(seenPostTokens).toEqual(['tok-rotated']);

    // While hidden, 20s tick does not retry.
    failPost = false;
    setVisibilityState('hidden');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(result.current.queuedCount).toBe(1);

    // Once visible, 20s tick retries with the rotated token (refresh then POST).
    setVisibilityState('visible');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(result.current.queuedCount).toBe(0);
    expect(result.current.message).toEqual({ key: 'saved', count: 1 });
    expect(seenPostTokens).toEqual(['tok-rotated', 'tok-rotated']);
  });

  it('refreshes and rebases reopened queued edits and confirms repriced edits on Save', async () => {
    const oldP1 = makePrice('p1', {
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    // Server rate jumped from 20 to 25 so p1's TMT changed while USD stayed 10.
    const serverP1 = makePrice('p1', {
      price: '10',
      priceInTmt: '250',
      displayPriceTmt: '250',
    });
    const newRates = [
      { id: 1, name: 'Manat', rate: 25, currency: 'TMT', isDefault: true },
    ];

    vi.mocked(readOwner).mockReturnValue({ id: 'u1', grade: 'ADMIN' });
    storesByUser.u1 = makeMockStore(
      {
        prices: [oldP1],
        rates: tmtRates,
        categories: sampleCategories,
        savedAt: 1000,
      },
      {
        p1: {
          id: 'p1',
          base: baseOf(oldP1),
          patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
          source: 'usd',
          queued: true,
        },
      },
    );

    const posted: unknown[] = [];
    fetchMock.mockImplementation(async ({ path, method, body }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: [serverP1] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: newRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        posted.push(body);
        return {
          success: true,
          data: {
            saved: [
              {
                ...serverP1,
                price: '12',
                priceInTmt: '300',
                displayPriceTmt: '300',
              },
            ],
            conflicts: [],
            missing: [],
            saleInvalid: [],
          },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());

    // Reopen with queued edit -> refreshes first -> rebase marks p1 repriced & un-queued.
    await waitFor(() =>
      expect(result.current.edits.p1?.notice).toBe('repriced'),
    );
    expect(result.current.queuedCount).toBe(0);
    expect(result.current.edits.p1?.patch.priceInTmt).toBe('300');
    expect(posted).toHaveLength(0);

    // Pressing Save confirms the repriced edit, clears notice, and posts it.
    act(() => {
      result.current.save();
    });
    await waitFor(() =>
      expect(result.current.message).toEqual({ key: 'saved', count: 1 }),
    );
    expect(posted).toHaveLength(1);
    expect(result.current.edits).toEqual({});
  });

  it('refreshes on window online even when status is ready and nothing is queued', async () => {
    const cachedPrice = makePrice('p1', { name: 'Old Offline Name' });
    const freshPrice = makePrice('p1', { name: 'Fresh Online Name' });

    setNavigatorOnline(false);
    vi.mocked(readOwner).mockReturnValue({ id: 'u1', grade: 'ADMIN' });
    storesByUser.u1 = makeMockStore({
      prices: [cachedPrice],
      rates: tmtRates,
      categories: sampleCategories,
      savedAt: 5000,
    });
    vi.mocked(useUserContext).mockReturnValue({
      user: undefined,
      setUser: setUserMock as never,
      accessToken: '',
      setAccessToken: setAccessTokenMock as never,
      isLoading: false,
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      json: async () => ({
        success: true,
        data: {
          accessToken: 'recovered-tok',
          user: { id: 'u1', grade: 'ADMIN' },
        },
      }),
    } as Response);
    mockStandardGets([freshPrice]);

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.prices[0].name).toBe('Old Offline Name');
    expect(result.current.queuedCount).toBe(0);

    setNavigatorOnline(true);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() =>
      expect(result.current.prices[0].name).toBe('Fresh Online Name'),
    );
    expect(result.current.online).toBe(true);
    expect(setAccessTokenMock).toHaveBeenCalledWith('recovered-tok');
  });

  it('retries refresh every 60s while visible after connection failure when nothing is queued', async () => {
    vi.useFakeTimers();
    const cachedPrice = makePrice('p1', { name: 'Cached' });
    const freshPrice = makePrice('p1', { name: 'Recovered' });
    let failGet = true;

    vi.mocked(readOwner).mockReturnValue({ id: 'u1', grade: 'ADMIN' });
    storesByUser.u1 = makeMockStore({
      prices: [cachedPrice],
      rates: tmtRates,
      categories: sampleCategories,
      savedAt: 5000,
    });

    fetchMock.mockImplementation(async ({ path, method }) => {
      if (path === '/api/prices' && method === 'GET') {
        if (failGet) throw new Error('Connection reset');
        return { success: true, data: [freshPrice] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe('ready');
    expect(result.current.online).toBe(false);
    expect(result.current.queuedCount).toBe(0);

    // While hidden, 60s tick does not retry.
    failGet = false;
    setVisibilityState('hidden');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(result.current.online).toBe(false);
    expect(result.current.prices[0].name).toBe('Cached');

    // Once visible, 60s tick retries refresh and recovers online status.
    setVisibilityState('visible');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(result.current.online).toBe(true);
    expect(result.current.prices[0].name).toBe('Recovered');
  });

  it('allows GET /api/prices up to 90s before timing out', async () => {
    vi.useFakeTimers();
    const slowPrices = deferred<{ success: boolean; data: SheetPrice[] }>();

    fetchMock.mockImplementation(({ path, method }) => {
      if (path === '/api/prices' && method === 'GET') {
        return slowPrices.promise;
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return Promise.resolve({ success: true, data: rawRates });
      }
      return Promise.resolve({ success: true });
    });

    const { result } = renderHook(() => useSheetSession());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    // Still waiting after 60s (would have timed out at 30s).
    expect(result.current.online).toBe(true);
    expect(result.current.status).toBe('loading');

    // At 90s it times out.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(result.current.online).toBe(false);
    expect(result.current.status).toBe('empty');
    expect(result.current.message).toEqual({ key: 'loadFailed' });
  });

  it('keeps existing savedAt when persisting snapshot after a save', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T10:00:00Z'));
    const p1 = makePrice('p1', { name: 'Before' });

    fetchMock.mockImplementation(async ({ path, method }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: [p1] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        return {
          success: true,
          data: {
            saved: [{ ...p1, name: 'After' }],
            conflicts: [],
            missing: [],
            saleInvalid: [],
          },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe('ready');
    const initialSavedAt = result.current.savedAt;
    expect(initialSavedAt).toBe(new Date('2026-06-01T10:00:00Z').getTime());

    // Advance time before saving.
    vi.setSystemTime(new Date('2026-06-01T10:05:00Z'));
    act(() => {
      result.current.change([{ id: 'p1', field: 'name', value: 'After' }]);
    });
    act(() => {
      result.current.save();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(result.current.message).toEqual({ key: 'saved', count: 1 });
    expect(result.current.savedAt).toBe(initialSavedAt);
    const lastSnapshot = storesByUser.u1.saveSnapshot.mock.calls.at(
      -1,
    )![0] as SheetSnapshot;
    expect(lastSnapshot.savedAt).toBe(initialSavedAt);
    expect(lastSnapshot.prices[0].name).toBe('After');
  });

  it('increases dataVersion after a successful save and after a refresh', async () => {
    const p1 = makePrice('p1', { name: 'Before' });
    let serverPrices = [p1];

    fetchMock.mockImplementation(async ({ path, method }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: serverPrices };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        serverPrices = [{ ...p1, name: 'After' }];
        return {
          success: true,
          data: {
            saved: serverPrices,
            conflicts: [],
            missing: [],
            saleInvalid: [],
          },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    const initialVersion = result.current.dataVersion;
    expect(initialVersion).toBeGreaterThan(0);

    act(() => {
      result.current.change([{ id: 'p1', field: 'name', value: 'After' }]);
    });
    act(() => {
      result.current.save();
    });

    await waitFor(() =>
      expect(result.current.message).toEqual({ key: 'saved', count: 1 }),
    );
    const afterSaveVersion = result.current.dataVersion;
    expect(afterSaveVersion).toBeGreaterThan(initialVersion);

    await act(async () => {
      const ok = await result.current.refresh();
      expect(ok).toBe(true);
    });
    expect(result.current.dataVersion).toBeGreaterThan(afterSaveVersion);
  });

  it('probes the network once without a toast when reopened from copy with no user', async () => {
    const cachedPrice = makePrice('p1', { name: 'Cached Phone' });
    vi.mocked(readOwner).mockReturnValue({ id: 'u1', grade: 'ADMIN' });
    storesByUser.u1 = makeMockStore({
      prices: [cachedPrice],
      rates: tmtRates,
      categories: sampleCategories,
      savedAt: 5000,
    });
    vi.mocked(useUserContext).mockReturnValue({
      user: undefined,
      setUser: setUserMock as never,
      accessToken: '',
      setAccessToken: setAccessTokenMock as never,
      isLoading: false,
    });

    // navigator.onLine is true, but the line is dead so /api/user throws.
    const globalFetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('No internet'));

    const { result, rerender } = renderHook(() => useSheetSession());

    await waitFor(() => expect(result.current.status).toBe('ready'));
    await waitFor(() => expect(result.current.online).toBe(false));
    expect(result.current.message).toBeNull();
    expect(globalFetchSpy).toHaveBeenCalledTimes(1);

    // Rerendering must not loop the probe.
    rerender();
    await act(async () => {
      await Promise.resolve();
    });
    expect(globalFetchSpy).toHaveBeenCalledTimes(1);
    expect(result.current.message).toBeNull();
  });

  it('refuses to open cached store when cookie userId does not match readOwner (shared computer)', async () => {
    const u1Price = makePrice('p1', { name: 'U1 Private' });
    vi.mocked(readOwner).mockReturnValue({ id: 'u1', grade: 'ADMIN' });
    storesByUser.u1 = makeMockStore({
      prices: [u1Price],
      rates: tmtRates,
      categories: sampleCategories,
      savedAt: 5000,
    });
    // Cookie belongs to u2 while localStorage owner is still u1.
    setRefreshCookie('u2', 'ADMIN');
    expect(cookieUserId()).toBe('u2');

    // Online & UserContext still loading -> stays loading without opening u1's store.
    vi.mocked(useUserContext).mockReturnValue({
      user: undefined,
      setUser: setUserMock as never,
      accessToken: '',
      setAccessToken: setAccessTokenMock as never,
      isLoading: true,
    });

    const { result, unmount } = renderHook(() => useSheetSession());
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.status).toBe('loading');
    expect(openStore).not.toHaveBeenCalled();
    expect(result.current.prices).toEqual([]);
    unmount();

    // Offline with mismatched cookie -> status 'empty', u1 store still never opened.
    setNavigatorOnline(false);
    const offlineHook = renderHook(() => useSheetSession());
    await waitFor(() =>
      expect(offlineHook.result.current.status).toBe('empty'),
    );
    expect(openStore).not.toHaveBeenCalled();
    offlineHook.unmount();

    // Unreadable cookie returns null from cookieUserId().
    document.cookie = `${AUTH_REFRESH_COOKIE_NAME}=not-a-jwt; path=/`;
    expect(cookieUserId()).toBeNull();
  });

  it('stops on focus/visibility/refresh when signed out in another tab without clearing stored edits', async () => {
    mockStandardGets([makePrice('p1')]);
    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    act(() => {
      result.current.change([{ id: 'p1', field: 'name', value: 'Local Edit' }]);
    });
    const saveEditsCountBefore = storesByUser.u1.saveEdits.mock.calls.length;

    // Another tab signed out (cookie removed).
    setRefreshCookie(false);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => expect(result.current.status).toBe('signedOut'));
    expect(storesByUser.u1.close).toHaveBeenCalledTimes(1);
    expect(clearSheetData).not.toHaveBeenCalled();
    expect(storesByUser.u1.saveEdits.mock.calls.length).toBe(
      saveEditsCountBefore,
    );
    expect(result.current.edits).toEqual({});
    expect(result.current.prices).toEqual([]);
  });

  it('stops and reloads before next chunk when another tab switches users, never sending old user edits', async () => {
    const allPrices = Array.from({ length: 26 }, (_, i) =>
      makePrice(`p${i + 1}`, { name: `Phone ${i + 1}` }),
    );
    const reloadMock = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, reload: reloadMock },
    });

    const postedChunks: number[] = [];
    fetchMock.mockImplementation(async ({ path, method, body }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: allPrices };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        postedChunks.push(body.edits.length);
        // Simulate another tab switching to u2 right after chunk 1 completes.
        setRefreshCookie('u2', 'ADMIN');
        const saved = body.edits.map(
          (item: { id: string }) => allPrices.find((p) => p.id === item.id)!,
        );
        return {
          success: true,
          data: {
            saved,
            conflicts: [],
            missing: [],
            saleInvalid: [],
            choiceGone: [],
          },
        };
      }
      return { success: true };
    });

    try {
      const { result } = renderHook(() => useSheetSession());
      await waitFor(() => expect(result.current.status).toBe('ready'));

      act(() => {
        result.current.change(
          allPrices.map((p, idx) => ({
            id: p.id,
            field: 'name',
            value: `Edited ${idx + 1}`,
          })),
        );
      });
      act(() => {
        result.current.save();
      });

      await waitFor(() => expect(reloadMock).toHaveBeenCalledTimes(1));
      // Chunk 2 must never have been sent after cookie changed to u2.
      expect(postedChunks).toEqual([25]);
      expect(result.current.status).toBe('loading');
      expect(result.current.edits).toEqual({});
      expect(storesByUser.u1.close).toHaveBeenCalledTimes(1);
      expect(clearSheetData).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
    }
  });

  it('retries edits one by one when a multi-edit chunk returns success:false, saves good rows, and continues to next chunk', async () => {
    // 26 rows -> chunk 1 (25 rows, p2 is bad) + chunk 2 (1 row, p26).
    const allPrices = Array.from({ length: 26 }, (_, i) =>
      makePrice(`p${i + 1}`, { name: `Item ${i + 1}` }),
    );
    const postedSizes: number[] = [];

    fetchMock.mockImplementation(async ({ path, method, body }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: allPrices };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        const items = body.edits as Array<{
          id: string;
          patch: { name?: string };
        }>;
        postedSizes.push(items.length);
        if (items.some((e) => e.id === 'p2')) {
          return { success: false, message: 'Bad row p2' };
        }
        const saved = items.map((item) => ({
          ...allPrices.find((p) => p.id === item.id)!,
          name: item.patch.name ?? 'saved',
        }));
        return {
          success: true,
          data: {
            saved,
            conflicts: [],
            missing: [],
            saleInvalid: [],
            choiceGone: [],
          },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    act(() => {
      result.current.change(
        allPrices.map((p, idx) => ({
          id: p.id,
          field: 'name',
          value: `Good ${idx + 1}`,
        })),
      );
    });
    act(() => {
      result.current.save();
    });

    await waitFor(() => {
      expect(result.current.saving).toBeNull();
      expect(result.current.message).toEqual({ key: 'saveFailed' });
    });

    // Chunk 1 (25) failed -> 25 single-item retries -> chunk 2 (1) succeeded.
    expect(postedSizes[0]).toBe(25);
    expect(postedSizes.slice(1, 26)).toEqual(Array(25).fill(1));
    expect(postedSizes[26]).toBe(1);
    // Only p2 remains in edits (un-queued); all other 25 rows saved.
    expect(Object.keys(result.current.edits)).toEqual(['p2']);
    expect(result.current.edits.p2?.queued).toBeUndefined();
    expect(result.current.pricesById.get('p1')?.name).toBe('Good 1');
    expect(result.current.pricesById.get('p26')?.name).toBe('Good 26');
    expect(staleRefreshMock).toHaveBeenCalledTimes(1);
  });

  it('keeps edits queued when the server fails, instead of treating them as bad rows', async () => {
    const allPrices = [makePrice('p1'), makePrice('p2')];
    const postedSizes: number[] = [];

    fetchMock.mockImplementation(async ({ path, method, body }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: allPrices };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        postedSizes.push((body.edits as unknown[]).length);
        return { success: false, message: SHEET_SERVER_ERROR };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    act(() => {
      result.current.change(
        allPrices.map((p) => ({ id: p.id, field: 'name', value: 'New' })),
      );
    });
    act(() => {
      result.current.save();
    });

    await waitFor(() => {
      expect(result.current.saving).toBeNull();
      expect(result.current.message).toEqual({ key: 'saveFailed' });
    });

    // The chunk, then each of its two rows once: no endless resending.
    expect(postedSizes).toEqual([2, 1, 1]);
    expect(result.current.edits.p1?.queued).toBe(true);
    expect(result.current.edits.p2?.queued).toBe(true);
  });

  it('marks choiceGone from save response, counts it as needing attention, and blocks it in save()', async () => {
    const p1 = makePrice('p1', { name: 'Phone 1' });
    const p2 = makePrice('p2', { name: 'Phone 2' });

    fetchMock.mockImplementation(async ({ path, method }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: [p1, p2] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        return {
          success: true,
          data: {
            saved: [{ ...p1, name: 'Updated 1' }],
            conflicts: [],
            missing: [],
            saleInvalid: [],
            choiceGone: ['p2'],
          },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    act(() => {
      result.current.change([
        { id: 'p1', field: 'name', value: 'Updated 1' },
        { id: 'p2', field: 'rate', value: 2 },
      ]);
    });
    act(() => {
      result.current.save();
    });

    await waitFor(() =>
      expect(result.current.message).toEqual({
        key: 'needsAttention',
        count: 1,
      }),
    );
    expect(result.current.edits.p1).toBeUndefined();
    expect(result.current.edits.p2?.notice).toBe('choiceGone');
    expect(result.current.queuedCount).toBe(0);

    // Pressing save again skips choiceGone edits.
    const postsBefore = fetchMock.mock.calls.filter(
      ([{ method }]) => method === 'POST',
    ).length;
    act(() => {
      result.current.save();
    });
    expect(
      fetchMock.mock.calls.filter(([{ method }]) => method === 'POST').length,
    ).toBe(postsBefore);
  });

  it('runs a silent refresh after conflicts so rates update for keepMine and rebase can turn conflicts into repriced', async () => {
    const p1 = makePrice('p1', {
      name: 'Rate Victim',
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    const p2 = makePrice('p2', {
      name: 'True Conflict',
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    // Server rate changed 20 -> 25; p1 moved only from rate, p2 also changed USD to 15.
    const serverP1 = makePrice('p1', {
      name: 'Rate Victim',
      price: '10',
      priceInTmt: '250',
      displayPriceTmt: '250',
    });
    const serverP2 = makePrice('p2', {
      name: 'True Conflict',
      price: '15',
      priceInTmt: '375',
      displayPriceTmt: '375',
    });
    const movedRates = [
      { id: 1, name: 'Manat', rate: 25, currency: 'TMT', isDefault: true },
      { id: 2, name: 'Bazar', rate: 25, currency: 'TMT', isDefault: false },
    ];
    let afterPost = false;

    fetchMock.mockImplementation(async ({ path, method }) => {
      if (path === '/api/prices' && method === 'GET') {
        return {
          success: true,
          data: afterPost ? [serverP1, serverP2] : [p1, p2],
        };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return {
          success: true,
          data: afterPost ? movedRates : rawRates,
        };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        afterPost = true;
        return {
          success: true,
          data: {
            saved: [],
            conflicts: [serverP1, serverP2],
            missing: [],
            saleInvalid: [],
            choiceGone: [],
          },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    act(() => {
      result.current.change([
        { id: 'p1', field: 'usd', value: 12 },
        { id: 'p2', field: 'usd', value: 12 },
      ]);
    });
    act(() => {
      result.current.save();
    });

    await waitFor(() =>
      expect(result.current.message).toEqual({
        key: 'needsAttention',
        count: 2,
      }),
    );

    // Silent refresh ran after conflicts, updating rates to 25.
    expect(result.current.rates.find((r) => r.id === 1)?.rate).toBe(25);
    // p1 was rebased into 'repriced' with the new rate (12 * 25 = 300).
    expect(result.current.edits.p1?.notice).toBe('repriced');
    expect(result.current.edits.p1?.patch.priceInTmt).toBe('300');
    // p2 remains a true conflict; keepMine now computes TMT with today's rate 25.
    expect(result.current.edits.p2?.notice).toBe('conflict');
    act(() => {
      result.current.keepMine('p2');
    });
    expect(result.current.edits.p2?.notice).toBeUndefined();
    expect(result.current.edits.p2?.patch.priceInTmt).toBe('300');
    expect(result.current.edits.p2?.rate).toBe(25);
  });

  it('suppresses repeated queued messages on 20s retries after clearMessage, then shows saved when online', async () => {
    vi.useFakeTimers();
    const p1 = makePrice('p1', { name: 'Retry Quiet' });
    let failNetwork = false;

    fetchMock.mockImplementation(async ({ path, method }) => {
      if (failNetwork) throw new Error('Server unreachable');
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: [p1] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        return {
          success: true,
          data: {
            saved: [{ ...p1, name: 'Saved Later' }],
            conflicts: [],
            missing: [],
            saleInvalid: [],
          },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe('ready');

    failNetwork = true;
    act(() => {
      result.current.change([
        { id: 'p1', field: 'name', value: 'Saved Later' },
      ]);
    });
    act(() => {
      result.current.save();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.message).toEqual({ key: 'queued' });
    expect(result.current.queuedCount).toBe(1);

    act(() => {
      result.current.clearMessage();
    });
    expect(result.current.message).toBeNull();

    // Several 20s retries while unreachable must leave message null.
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(result.current.message).toBeNull();
      expect(result.current.queuedCount).toBe(1);
    }

    // Once reachable, the next retry shows saved.
    failNetwork = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(result.current.queuedCount).toBe(0);
    expect(result.current.message).toEqual({ key: 'saved', count: 1 });
  });

  it('suppresses repeated saveFailed messages for held serverError rows on 20s retries and shows saved when others save', async () => {
    vi.useFakeTimers();
    const p1 = makePrice('p1', { name: 'Row 1' });
    const p2 = makePrice('p2', { name: 'Row 2' });
    let mode: 'allServerError' | 'p1SavesP2ServerError' | 'allOk' =
      'allServerError';

    fetchMock.mockImplementation(async ({ path, method, body }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: [p1, p2] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        const items = body.edits as Array<{ id: string }>;
        if (mode === 'allServerError') {
          return { success: false, message: SHEET_SERVER_ERROR };
        }
        if (mode === 'p1SavesP2ServerError') {
          if (items.some((e) => e.id === 'p2')) {
            return { success: false, message: SHEET_SERVER_ERROR };
          }
          return {
            success: true,
            data: {
              saved: [{ ...p1, name: 'Row 1 Updated' }],
              conflicts: [],
              missing: [],
              saleInvalid: [],
            },
          };
        }
        return {
          success: true,
          data: {
            saved: items.map((item) => ({
              ...(item.id === 'p1' ? p1 : p2),
              name: `${item.id} Updated`,
            })),
            conflicts: [],
            missing: [],
            saleInvalid: [],
          },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe('ready');

    act(() => {
      result.current.change([
        { id: 'p1', field: 'name', value: 'Row 1 Updated' },
        { id: 'p2', field: 'name', value: 'Row 2 Updated' },
      ]);
    });
    act(() => {
      result.current.save();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.message).toEqual({ key: 'saveFailed' });
    expect(result.current.queuedCount).toBe(2);

    act(() => {
      result.current.clearMessage();
    });
    expect(result.current.message).toBeNull();

    // Repeated 20s retries returning SHEET_SERVER_ERROR stay quiet.
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(result.current.message).toBeNull();
      expect(result.current.queuedCount).toBe(2);
    }

    // One row saves while the other is still held with serverError -> shows saved.
    mode = 'p1SavesP2ServerError';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(result.current.message).toEqual({ key: 'saved', count: 1 });
    expect(result.current.queuedCount).toBe(1);

    // Clear and retry while p2 alone still hits serverError -> stays quiet.
    act(() => {
      result.current.clearMessage();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(result.current.message).toBeNull();
    expect(result.current.queuedCount).toBe(1);

    // p2 finally succeeds -> shows saved.
    mode = 'allOk';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(result.current.queuedCount).toBe(0);
    expect(result.current.message).toEqual({ key: 'saved', count: 1 });
  });

  it('still shows saveFailed when a row is rejected and unqueued during a 20s retry', async () => {
    vi.useFakeTimers();
    const p1 = makePrice('p1', { name: 'Bad Row' });
    let rejectRow = false;

    fetchMock.mockImplementation(async ({ path, method }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: [p1] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        if (!rejectRow) {
          return { success: false, message: SHEET_SERVER_ERROR };
        }
        return { success: false, message: 'Validation failed' };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe('ready');

    act(() => {
      result.current.change([{ id: 'p1', field: 'name', value: 'Edited' }]);
    });
    act(() => {
      result.current.save();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.message).toEqual({ key: 'saveFailed' });
    expect(result.current.queuedCount).toBe(1);

    act(() => {
      result.current.clearMessage();
    });
    expect(result.current.message).toBeNull();

    // Next 20s retry rejects and unqueues the row -> must show saveFailed.
    rejectRow = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(result.current.queuedCount).toBe(0);
    expect(result.current.message).toEqual({ key: 'saveFailed' });
  });

  it('still shows needsAttention during a 20s retry when a conflict occurs', async () => {
    vi.useFakeTimers();
    const p1 = makePrice('p1', { name: 'Orig' });
    const serverP1 = makePrice('p1', { name: 'Changed By Other' });
    let failNetwork = false;
    let conflicted = false;

    fetchMock.mockImplementation(async ({ path, method }) => {
      if (failNetwork) throw new Error('Offline');
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: conflicted ? [serverP1] : [p1] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        conflicted = true;
        return {
          success: true,
          data: {
            saved: [],
            conflicts: [serverP1],
            missing: [],
            saleInvalid: [],
          },
        };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe('ready');

    failNetwork = true;
    act(() => {
      result.current.change([{ id: 'p1', field: 'name', value: 'Mine' }]);
    });
    act(() => {
      result.current.save();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.message).toEqual({ key: 'queued' });

    act(() => {
      result.current.clearMessage();
    });
    failNetwork = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(result.current.message).toEqual({
      key: 'needsAttention',
      count: 1,
    });
  });

  it('shows saved during a 20s retry when one row saves and two held rows abort on serverError', async () => {
    vi.useFakeTimers();
    const p1 = makePrice('p1', { name: 'Row 1' });
    const p2 = makePrice('p2', { name: 'Row 2' });
    const p3 = makePrice('p3', { name: 'Row 3' });
    let phase: 'allFail' | 'p1Saves' = 'allFail';

    fetchMock.mockImplementation(async ({ path, method, body }) => {
      if (path === '/api/prices' && method === 'GET') {
        return { success: true, data: [p1, p2, p3] };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        const items = body.edits as Array<{ id: string }>;
        if (phase === 'allFail') {
          return { success: false, message: SHEET_SERVER_ERROR };
        }
        if (items.length === 1 && items[0].id === 'p1') {
          return {
            success: true,
            data: {
              saved: [{ ...p1, name: 'Row 1 Updated' }],
              conflicts: [],
              missing: [],
              saleInvalid: [],
            },
          };
        }
        return { success: false, message: SHEET_SERVER_ERROR };
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe('ready');

    act(() => {
      result.current.change([
        { id: 'p1', field: 'name', value: 'Row 1 Updated' },
        { id: 'p2', field: 'name', value: 'Row 2 Updated' },
        { id: 'p3', field: 'name', value: 'Row 3 Updated' },
      ]);
    });
    act(() => {
      result.current.save();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.message).toEqual({ key: 'saveFailed' });
    expect(result.current.queuedCount).toBe(3);

    act(() => {
      result.current.clearMessage();
    });
    phase = 'p1Saves';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(result.current.message).toEqual({ key: 'saved', count: 1 });
    expect(result.current.queuedCount).toBe(2);
  });

  it('shows saved during a 20s retry when the first chunk saves 25 edits and the second fails with a connection error', async () => {
    vi.useFakeTimers();
    const allPrices = Array.from({ length: 26 }, (_, i) =>
      makePrice(`p${i + 1}`, { name: `Phone ${i + 1}` }),
    );
    let phase: 'offline' | 'partialRetry' = 'offline';
    let retryPostCount = 0;

    fetchMock.mockImplementation(async ({ path, method, body }) => {
      if (path === '/api/prices' && method === 'GET') {
        if (phase === 'offline' && fetchMock.mock.calls.length > 2) {
          throw new Error('Offline');
        }
        return { success: true, data: allPrices };
      }
      if (path === '/api/prices/rate' && method === 'GET') {
        return { success: true, data: rawRates };
      }
      if (path === '/api/prices/sheet' && method === 'POST') {
        if (phase === 'offline') {
          throw new Error('Offline');
        }
        retryPostCount += 1;
        if (retryPostCount === 1) {
          const items = body.edits as Array<{
            id: string;
            patch: { name?: string };
          }>;
          const saved = items.map((item) => ({
            ...allPrices.find((p) => p.id === item.id)!,
            name: item.patch.name ?? 'saved',
          }));
          return {
            success: true,
            data: {
              saved,
              conflicts: [],
              missing: [],
              saleInvalid: [],
            },
          };
        }
        throw new Error('Connection dropped on chunk 2');
      }
      return { success: true };
    });

    const { result } = renderHook(() => useSheetSession());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe('ready');

    act(() => {
      result.current.change(
        allPrices.map((p, idx) => ({
          id: p.id,
          field: 'name',
          value: `Edited ${idx + 1}`,
        })),
      );
    });
    act(() => {
      result.current.save();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.message).toEqual({ key: 'queued' });
    expect(result.current.queuedCount).toBe(26);

    act(() => {
      result.current.clearMessage();
    });
    phase = 'partialRetry';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });

    expect(result.current.queuedCount).toBe(1);
    expect(result.current.message).toEqual({ key: 'saved', count: 25 });
  });
});

describe('keepOfflineCopy', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('posts CACHE_PRICE_SHEET with only same-origin /_next/static/ assets and never throws', async () => {
    const actual = await vi.importActual<
      typeof import('@/pages/admin/prices/sheet/offlineCopy')
    >('@/pages/admin/prices/sheet/offlineCopy');

    const postMessage = vi.fn();
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      value: {
        ready: Promise.resolve({ active: { postMessage } }),
      },
    });
    Object.defineProperty(document, 'readyState', {
      configurable: true,
      value: 'complete',
    });
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      {
        name: `${window.location.origin}/_next/static/chunks/sheet.js`,
      } as PerformanceEntry,
      {
        name: `${window.location.origin}/_next/static/css/app.css?v=1`,
      } as PerformanceEntry,
      {
        name: `${window.location.origin}/api/prices`,
      } as PerformanceEntry,
      {
        name: 'https://other.example/_next/static/chunks/foreign.js',
      } as PerformanceEntry,
    ]);

    await actual.keepOfflineCopy();

    expect(postMessage).toHaveBeenCalledWith({
      type: 'CACHE_PRICE_SHEET',
      path: window.location.pathname,
      assets: [
        '/_next/static/chunks/sheet.js',
        '/_next/static/css/app.css?v=1',
      ],
    });

    // Rejecting serviceWorker.ready must never throw.
    Object.defineProperty(window.navigator, 'serviceWorker', {
      configurable: true,
      value: {
        ready: Promise.reject(new Error('SW disabled')),
      },
    });
    await expect(actual.keepOfflineCopy()).resolves.toBeUndefined();
  });
});
