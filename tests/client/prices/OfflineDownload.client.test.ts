// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import { baseOf } from '@/lib/priceSheetSave';
import * as priceListLib from '@/pages/admin/prices/priceList/lib';
import DownloadPanel, {
  type ExportActions,
} from '@/pages/admin/prices/sheet/DownloadPanel';
import { formatSavedTime } from '@/pages/admin/prices/sheet/formatSavedTime';
import type { SheetColumnId } from '@/pages/admin/prices/sheet/gridModel';
import { keepOfflineCopy } from '@/pages/admin/prices/sheet/offlineCopy';
import PriceSheet from '@/pages/admin/prices/sheet/PriceSheet';
import SheetSidebar, {
  type SidebarTab,
} from '@/pages/admin/prices/sheet/SheetSidebar';
import {
  clearSheetData,
  loadDownloadSnapshot,
  openStore,
  readOwner,
  saveDownloadSnapshot,
  writeOwner,
  type DownloadSnapshot,
} from '@/pages/admin/prices/sheet/store';
import type { SheetEdits, SheetPrice } from '@/pages/admin/prices/sheet/types';
import { useSheetSession } from '@/pages/admin/prices/sheet/useSheetSession';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { AUTH_REFRESH_COOKIE_NAME } from '@/pages/lib/constants';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useStalePrices } from '@/pages/lib/StalePricesContext';
import type { BrandProps, ExtendedCategory } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import type { Prices } from '@prisma/client';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import mockRouter from 'next-router-mock';
import React, { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: vi.fn(),
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: vi.fn(),
}));

vi.mock('@/pages/lib/StalePricesContext', () => ({
  useStalePrices: vi.fn(),
}));

vi.mock('@/pages/lib/fetch', () => ({
  useFetchWithCreds: vi.fn(),
}));

vi.mock('@/pages/admin/prices/sheet/offlineCopy', () => ({
  keepOfflineCopy: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/pages/admin/prices/sheet/SheetGrid', async () => {
  const ReactMod = await import('react');
  return {
    __esModule: true,
    default: ReactMod.forwardRef(function MockSheetGrid() {
      return ReactMod.createElement('div', { 'data-testid': 'mock-grid' });
    }),
  };
});

interface FakeStoreDef {
  keyPath: string | null;
  records: Map<string, unknown>;
}

interface FakeDbData {
  version: number;
  stores: Map<string, FakeStoreDef>;
}

interface FakeOpenHandle {
  close: () => void;
  onversionchange: (() => void) | null;
}

class FakeMemoryStorage implements Storage {
  private data = new Map<string, string>();

  get length(): number {
    return this.data.size;
  }

  clear(): void {
    this.data.clear();
  }

  getItem(key: string): string | null {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }

  key(index: number): string | null {
    return Array.from(this.data.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

function createFakeIndexedDB() {
  const databases = new Map<string, FakeDbData>();
  const openDbs = new Map<string, Set<FakeOpenHandle>>();
  let nextWriteHook: ((complete: () => void) => void) | null = null;

  function cloneValue<T>(value: T): T {
    return structuredClone(value);
  }

  function createDatabaseHandle(name: string, dbData: FakeDbData) {
    let closed = false;
    const handle = {
      name,
      get version() {
        return dbData.version;
      },
      get objectStoreNames() {
        return {
          contains(storeName: string): boolean {
            return dbData.stores.has(storeName);
          },
        };
      },
      onversionchange: null as (() => void) | null,
      createObjectStore(storeName: string, options?: IDBObjectStoreParameters) {
        const keyPath =
          typeof options?.keyPath === 'string' ? options.keyPath : null;
        if (!dbData.stores.has(storeName)) {
          dbData.stores.set(storeName, { keyPath, records: new Map() });
        }
        return {};
      },
      transaction(storeName: string, mode: IDBTransactionMode = 'readonly') {
        if (closed) throw new Error('Database connection is closed');
        const storeDef = dbData.stores.get(storeName);
        if (!storeDef) throw new Error(`Object store not found: ${storeName}`);

        const pendingStaged = new Map(storeDef.records);
        const tx: {
          error: Error | null;
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          onabort: (() => void) | null;
          objectStore: (requested: string) => unknown;
          abort: () => void;
        } = {
          error: null,
          oncomplete: null,
          onerror: null,
          onabort: null,
          abort() {
            tx.error = new Error('Transaction aborted');
            tx.onabort?.();
          },
          objectStore(requested: string) {
            if (requested !== storeName) {
              throw new Error(`Store ${requested} not in transaction`);
            }
            return {
              get(key: string) {
                const req = {
                  result: undefined as unknown,
                  error: null as Error | null,
                  onsuccess: null as (() => void) | null,
                  onerror: null as (() => void) | null,
                };
                queueMicrotask(() => {
                  const raw = storeDef.records.get(key);
                  req.result = raw === undefined ? undefined : cloneValue(raw);
                  req.onsuccess?.();
                });
                return req;
              },
              getAll() {
                const req = {
                  result: undefined as unknown,
                  error: null as Error | null,
                  onsuccess: null as (() => void) | null,
                  onerror: null as (() => void) | null,
                };
                queueMicrotask(() => {
                  req.result = Array.from(storeDef.records.values()).map((v) =>
                    cloneValue(v),
                  );
                  req.onsuccess?.();
                });
                return req;
              },
              count() {
                const req = {
                  result: undefined as unknown,
                  error: null as Error | null,
                  onsuccess: null as (() => void) | null,
                  onerror: null as (() => void) | null,
                };
                queueMicrotask(() => {
                  req.result = storeDef.records.size;
                  req.onsuccess?.();
                });
                return req;
              },
              put(value: Record<string, unknown>, explicitKey?: string) {
                const key =
                  explicitKey ??
                  (storeDef.keyPath
                    ? String(value[storeDef.keyPath])
                    : undefined);
                if (!key) throw new Error('Missing key for put');
                pendingStaged.set(key, cloneValue(value));
                return {};
              },
              delete(key: string) {
                pendingStaged.delete(key);
                return {};
              },
            };
          },
        };

        if (mode === 'readwrite') {
          const hook = nextWriteHook;
          nextWriteHook = null;
          const complete = () => {
            storeDef.records = pendingStaged;
            tx.oncomplete?.();
          };
          queueMicrotask(() => {
            if (hook != null) {
              hook(complete);
            } else {
              complete();
            }
          });
        }
        return tx;
      },
      close() {
        closed = true;
        openDbs.get(name)?.delete(handle);
      },
    };

    if (!openDbs.has(name)) openDbs.set(name, new Set());
    openDbs.get(name)?.add(handle);
    return handle;
  }

  const factory = {
    open(name: string, version = 1) {
      const req = {
        result: null as unknown,
        error: null as Error | null,
        transaction: null as { abort: () => void } | null,
        onupgradeneeded: null as
          | ((event: { oldVersion: number; newVersion: number }) => void)
          | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };

      queueMicrotask(() => {
        const existing = databases.get(name);
        const oldVersion = existing ? existing.version : 0;

        if (!existing || existing.version < version) {
          const working: FakeDbData = existing
            ? { version, stores: new Map(existing.stores) }
            : { version, stores: new Map() };
          let aborted = false;
          const dbHandle = createDatabaseHandle(name, working);
          req.result = dbHandle;
          req.transaction = {
            abort() {
              aborted = true;
            },
          };
          req.onupgradeneeded?.({ oldVersion, newVersion: version });
          if (aborted) {
            dbHandle.close();
            req.error = new Error('Upgrade aborted');
            req.onerror?.();
            return;
          }
          databases.set(name, working);
          req.onsuccess?.();
          return;
        }

        req.result = createDatabaseHandle(name, existing);
        req.onsuccess?.();
      });

      return req;
    },
    deleteDatabase(name: string) {
      const req = {
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      queueMicrotask(() => {
        Array.from(openDbs.get(name) ?? []).forEach((conn) =>
          conn.onversionchange?.(),
        );
        databases.delete(name);
        req.onsuccess?.();
      });
      return req;
    },
  };

  return {
    factory: factory as unknown as IDBFactory,
    getDatabase: (name: string) => databases.get(name),
    hasDatabase: (name: string) => databases.has(name),
    setNextWriteHook: (hook: ((complete: () => void) => void) | null) => {
      nextWriteHook = hook;
    },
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

function setRefreshCookie(userId: string | false, grade = 'ADMIN') {
  if (userId === false) {
    document.cookie = `${AUTH_REFRESH_COOKIE_NAME}=; path=/; max-age=0`;
  } else {
    document.cookie = `${AUTH_REFRESH_COOKIE_NAME}=${makeRefreshJwt(userId, grade)}; path=/`;
  }
}

function setNavigatorOnline(value: boolean) {
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    value,
  });
}

function setPhoneViewport(isPhone: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: isPhone,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function makePrice(id: string, overrides: Partial<Prices> = {}): Prices {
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
    ...overrides,
  };
}

const sampleCategories: ExtendedCategory[] = [
  {
    id: 'cat-1',
    name: '{"en":"Phones","ru":"Телефоны","tk":"Telefonlar"}',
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
  {
    id: 'cat-2',
    name: '{"en":"Tablets","ru":"Планшеты","tk":"Planşetler"}',
    slug: 'tablets',
    imgUrl: null,
    popular: false,
    sortOrder: 1,
    deletedAt: null,
    predecessorId: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    successorCategories: [],
  },
];

const sampleBrands: BrandProps[] = [
  { id: 'brand-1', name: 'Apple' } as BrandProps,
  { id: 'brand-2', name: 'Samsung' } as BrandProps,
];

const sampleRates: priceListLib.PriceListRate[] = [
  { id: 1, name: 'Manat', rate: 20, isDefault: true },
  { id: 2, name: 'Bazar', rate: 25, isDefault: false },
];

const samplePrices: Prices[] = [
  makePrice('p1', {
    name: 'Phone A',
    price: '10',
    priceInTmt: '200',
    categoryId: 'cat-1',
  }),
  makePrice('p2', {
    name: 'Tablet B',
    price: '20',
    priceInTmt: '400',
    categoryId: 'cat-2',
  }),
];

const sampleBrandPriceIds: Record<string, string[]> = {
  'brand-1': ['p1'],
  'brand-2': ['p2'],
};

function wrapIntl(children: React.ReactElement) {
  return React.createElement(
    NextIntlClientProvider,
    {
      locale: 'en',
      messages: enMessages,
    } as unknown as React.ComponentProps<typeof NextIntlClientProvider>,
    children,
  );
}

function makeActionsRef(): React.MutableRefObject<ExportActions | null> {
  return { current: null };
}

describe('OfflineDownload', () => {
  let fakeIdb: ReturnType<typeof createFakeIndexedDB>;
  let fakeStorage: FakeMemoryStorage;
  let buildBlobSpy: ReturnType<typeof vi.spyOn>;
  let assignSpy: ReturnType<typeof vi.fn>;
  let originalLocation: Location;
  let originalCreateObjectURL: typeof URL.createObjectURL;
  let originalRevokeObjectURL: typeof URL.revokeObjectURL;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRouter.locale = 'en';
    mockRouter.setCurrentUrl('/admin/prices/sheet');
    fakeIdb = createFakeIndexedDB();
    fakeStorage = new FakeMemoryStorage();
    vi.stubGlobal('indexedDB', fakeIdb.factory);
    vi.stubGlobal('localStorage', fakeStorage);
    setNavigatorOnline(true);
    setRefreshCookie('u1', 'ADMIN');
    setPhoneViewport(false);

    Object.defineProperty(window.navigator, 'locks', {
      configurable: true,
      value: {
        request: vi.fn(
          (
            _name: string,
            _opts: { ifAvailable?: boolean },
            cb: (lock: { name: string }) => Promise<void> | void,
          ) => Promise.resolve(cb({ name: 'price-sheet' })),
        ),
      },
    });

    vi.mocked(useStalePrices).mockReturnValue({
      staleByProductId: {},
      staleCount: 0,
      refresh: vi.fn(),
    });

    vi.mocked(useCategoryContext).mockReturnValue({
      categories: sampleCategories,
      setCategories: vi.fn(),
      setSelectedCategoryId: vi.fn(),
    });

    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u1', grade: 'ADMIN' } as never,
      setUser: vi.fn(),
      accessToken: 'tok-1',
      setAccessToken: vi.fn(),
      isLoading: false,
    });

    buildBlobSpy = vi
      .spyOn(priceListLib, 'buildPriceListBlob')
      .mockResolvedValue(new Blob(['xlsx']));

    originalCreateObjectURL = URL.createObjectURL;
    originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn().mockReturnValue('blob:mock');
    URL.revokeObjectURL = vi.fn();

    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    originalLocation = window.location;
    assignSpy = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...originalLocation,
        assign: assignSpy,
      },
    });
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function mockLiveApi(
    options: {
      prices?: Prices[];
      failPrices?: boolean | 'network';
      failRates?: boolean | 'network';
      failBrands?: boolean | 'network';
    } = {},
  ) {
    const prices = options.prices ?? samplePrices;
    const fetchMock = vi.fn(async ({ path }: { path: string }) => {
      if (path === '/api/prices') {
        if (options.failPrices === 'network') {
          throw new TypeError('Failed to fetch');
        }
        if (options.failPrices) return { success: false, message: 'err' };
        return { success: true, data: prices };
      }
      if (path === '/api/prices/rate') {
        if (options.failRates === 'network') {
          throw new TypeError('Failed to fetch');
        }
        if (options.failRates) return { success: false, message: 'err' };
        return {
          success: true,
          data: [
            ...sampleRates.map((r) => ({ ...r, currency: 'TMT' })),
            {
              id: 99,
              name: 'AED',
              rate: 3.67,
              currency: 'AED',
              isDefault: false,
            },
          ],
        };
      }
      if (path === '/api/brand') {
        if (options.failBrands === 'network') {
          throw new TypeError('Failed to fetch');
        }
        if (options.failBrands) return { success: false, message: 'err' };
        return { success: true, data: sampleBrands };
      }
      if (path === '/api/prices/brands') {
        if (options.failBrands === 'network') {
          throw new TypeError('Failed to fetch');
        }
        if (options.failBrands) return { success: false, message: 'err' };
        return { success: true, data: sampleBrandPriceIds };
      }
      return { success: false, message: 'Unexpected path' };
    });
    vi.mocked(useFetchWithCreds).mockReturnValue(
      fetchMock as unknown as ReturnType<typeof useFetchWithCreds>,
    );
    return fetchMock;
  }

  describe('1. Saving download data online & preserving brands & sign-out cleanup', () => {
    it('saves prices, TMT rates, brands, brandPriceIds, and categories in existing snapshot store without DB version bump and clears on sign-out', async () => {
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      const store = await openStore('u1');
      await store.saveSnapshot({
        prices: [],
        rates: sampleRates,
        categories: sampleCategories,
        savedAt: 1000,
      });
      store.close();

      mockLiveApi();

      const actionsRef = createRef<ExportActions | null>();
      const onReadyChange = vi.fn();
      render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: true,
            version: 1,
            actionsRef,
            onReadyChange,
          }),
        ),
      );

      await waitFor(() => expect(onReadyChange).toHaveBeenLastCalledWith(true));

      await waitFor(async () => {
        const saved = await loadDownloadSnapshot('u1');
        expect(saved).not.toBeNull();
        expect(saved?.prices.map((p) => p.id)).toEqual(['p1', 'p2']);
        expect(saved?.rates.map((r) => r.id)).toEqual([1, 2]);
        expect(saved?.brands.map((b) => b.name)).toEqual(['Apple', 'Samsung']);
        expect(saved?.brandPriceIds).toEqual(sampleBrandPriceIds);
        expect(saved?.categories).toHaveLength(2);
        expect(typeof saved?.savedAt).toBe('number');
      });

      // DB version stayed 1 and grid snapshot under 'current' is still intact.
      const db = fakeIdb.getDatabase('price-sheet-u1');
      expect(db?.version).toBe(1);
      expect(db?.stores.get('snapshot')?.records.has('current')).toBe(true);
      expect(db?.stores.get('snapshot')?.records.has('download')).toBe(true);

      // Existing sign-out cleanup removes the saved download snapshot too.
      await clearSheetData();
      expect(fakeIdb.hasDatabase('price-sheet-u1')).toBe(false);
      expect(await loadDownloadSnapshot('u1')).toBeNull();
    });

    it('merges newer current snapshot prices/rates/categories with saved download brands', async () => {
      const olderPrice = makePrice('p1', { name: 'Older Phone', price: '10' });
      const newerPrice = makePrice('p1', { name: 'Newer Phone', price: '12' });

      await saveDownloadSnapshot('u1', {
        prices: [olderPrice],
        rates: [sampleRates[0]],
        brands: sampleBrands,
        brandPriceIds: sampleBrandPriceIds,
        categories: sampleCategories,
        savedAt: 1000,
      });

      const store = await openStore('u1');
      await store.saveSnapshot({
        prices: [newerPrice],
        rates: sampleRates,
        categories: sampleCategories,
        savedAt: 2000,
      });
      store.close();

      const merged = await loadDownloadSnapshot('u1');
      expect(merged?.prices.map((p) => p.name)).toEqual(['Newer Phone']);
      expect(merged?.rates.map((r) => r.id)).toEqual([1, 2]);
      expect(merged?.savedAt).toBe(2000);
      expect(merged?.brands.map((b) => b.name)).toEqual(['Apple', 'Samsung']);
      expect(merged?.brandPriceIds).toEqual(sampleBrandPriceIds);
    });

    it('stamps savedAt newer on online save so pre-save download snapshot never overrides saved prices offline', async () => {
      const preSavePrice = makePrice('p1', {
        name: 'Pre-Save Phone',
        price: '10',
      });
      const postSavePrice = makePrice('p1', {
        name: 'Post-Save Phone',
        price: '15',
      });

      vi.mocked(useFetchWithCreds).mockReturnValue(
        vi.fn(async ({ path, method }: { path: string; method: string }) => {
          if (path === '/api/prices' && method === 'GET') {
            return { success: true, data: [preSavePrice] };
          }
          if (path === '/api/prices/rate' && method === 'GET') {
            return {
              success: true,
              data: sampleRates.map((r) => ({ ...r, currency: 'TMT' })),
            };
          }
          if (path === '/api/prices/sheet' && method === 'POST') {
            return {
              success: true,
              data: {
                saved: [postSavePrice],
                conflicts: [],
                missing: [],
                saleInvalid: [],
              },
            };
          }
          return { success: true };
        }) as unknown as ReturnType<typeof useFetchWithCreds>,
      );

      const { result, unmount } = renderHook(() => useSheetSession());
      await waitFor(() => expect(result.current.status).toBe('ready'));

      const initialSavedAt = result.current.savedAt!;
      // Simulate Download tab saving a download snapshot at or slightly after initial load.
      await saveDownloadSnapshot('u1', {
        prices: [preSavePrice],
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: { 'brand-1': ['p1'] },
        categories: sampleCategories,
        savedAt: initialSavedAt,
      });

      // Edit and save online -> useSheetSession keeps savedAt unchanged while recording modifiedAt.
      act(() => {
        result.current.change([
          { id: 'p1', field: 'name', value: 'Post-Save Phone' },
        ]);
      });
      act(() => {
        result.current.save();
      });
      await waitFor(() =>
        expect(result.current.prices[0].name).toBe('Post-Save Phone'),
      );
      expect(result.current.savedAt).toBe(initialSavedAt);
      expect(result.current.modifiedAt!).toBeGreaterThan(initialSavedAt);
      unmount();

      // Reload offline -> loadDownloadSnapshot must return post-save prices + saved brands.
      const merged = await loadDownloadSnapshot('u1');
      expect(merged?.prices[0].name).toBe('Post-Save Phone');
      expect(merged?.brands.map((b) => b.name)).toEqual(['Apple', 'Samsung']);
    });

    it('does not overwrite a good saved brand list when brands fail to load online', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const initialSaved: DownloadSnapshot = {
        prices: [samplePrices[0]],
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: sampleBrandPriceIds,
        categories: sampleCategories,
        savedAt: 1700000000000,
      };
      await saveDownloadSnapshot('u1', initialSaved);

      const updatedPrices = [
        ...samplePrices,
        makePrice('p3', { name: 'Phone C', categoryId: 'cat-1' }),
      ];
      mockLiveApi({ prices: updatedPrices, failBrands: true });

      const actionsRef = createRef<ExportActions | null>();
      const onReadyChange = vi.fn();
      render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: true,
            version: 2,
            actionsRef,
            onReadyChange,
          }),
        ),
      );

      await waitFor(() => expect(onReadyChange).toHaveBeenLastCalledWith(true));

      await waitFor(async () => {
        const saved = await loadDownloadSnapshot('u1');
        expect(saved?.prices.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
        expect(saved?.brands.map((b) => b.name)).toEqual(['Apple', 'Samsung']);
        expect(saved?.brandPriceIds).toEqual(sampleBrandPriceIds);
      });

      errorSpy.mockRestore();
    });
  });

  describe('2. Offline fallback, connection failures, saved time, and returning online', () => {
    it('loads saved copy via readOwner() after reloading offline, shows saved time without fetch errors, populates categories, and downloads/mails', async () => {
      const savedAt = new Date().setHours(11, 45, 0, 0);
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      await saveDownloadSnapshot('u1', {
        prices: samplePrices,
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: sampleBrandPriceIds,
        categories: sampleCategories,
        savedAt,
      });

      setNavigatorOnline(false);
      // Simulate offline reload: no signed-in user in UserContext and empty CategoryContext.
      vi.mocked(useUserContext).mockReturnValue({
        user: undefined,
        setUser: vi.fn(),
        accessToken: undefined,
        setAccessToken: vi.fn(),
        isLoading: false,
      });
      const setCategoriesMock = vi.fn();
      vi.mocked(useCategoryContext).mockReturnValue({
        categories: [],
        setCategories: setCategoriesMock,
        setSelectedCategoryId: vi.fn(),
      });
      mockLiveApi({
        failPrices: 'network',
        failRates: 'network',
        failBrands: 'network',
      });

      const actionsRef = createRef<ExportActions | null>();
      const onReadyChange = vi.fn();
      render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: false,
            version: 0,
            actionsRef,
            onReadyChange,
          }),
        ),
      );

      await waitFor(() => expect(onReadyChange).toHaveBeenLastCalledWith(true));

      const expectedTime = formatSavedTime(savedAt);
      expect(
        screen.getByText(`Prices as of ${expectedTime}`),
      ).toBeInTheDocument();
      expect(screen.queryByText('Needs internet')).not.toBeInTheDocument();
      expect(
        screen.queryByText('Error fetching prices.'),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText('Error fetching exchange rates.'),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText('Error fetching brands.'),
      ).not.toBeInTheDocument();
      expect(setCategoriesMock).toHaveBeenCalledWith(sampleCategories);

      // Download works offline.
      const downloadBtn = screen.getByRole('button', { name: 'Download' });
      expect(downloadBtn).toBeEnabled();
      await act(async () => {
        fireEvent.click(downloadBtn);
      });
      await waitFor(() => expect(buildBlobSpy).toHaveBeenCalledTimes(1));

      // Send as mail works offline.
      const mailBtn = screen.getByRole('button', { name: 'Send as mail' });
      expect(mailBtn).toBeEnabled();
      await act(async () => {
        fireEvent.click(mailBtn);
      });
      await waitFor(() => expect(assignSpy).toHaveBeenCalledTimes(1));
      expect(assignSpy.mock.calls[0][0]).toMatch(/^mailto:\?subject=/);
    });

    it('falls back to saved copy with no error snackbar when live load fails for lack of connection, and returns to live data when back online', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const savedAt = new Date().setHours(9, 15, 0, 0);
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      await saveDownloadSnapshot('u1', {
        prices: [samplePrices[0]],
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: { 'brand-1': ['p1'] },
        categories: sampleCategories,
        savedAt,
      });

      let networkDown = true;
      const freshPrices = [
        makePrice('p1', {
          name: 'Phone A Live',
          price: '12',
          priceInTmt: '240',
          categoryId: 'cat-1',
        }),
        makePrice('p2', {
          name: 'Tablet B Live',
          price: '25',
          priceInTmt: '500',
          categoryId: 'cat-2',
        }),
      ];

      vi.mocked(useFetchWithCreds).mockReturnValue(
        vi.fn(async ({ path }: { path: string }) => {
          if (networkDown) throw new TypeError('Failed to fetch');
          if (path === '/api/prices')
            return { success: true, data: freshPrices };
          if (path === '/api/prices/rate') {
            return {
              success: true,
              data: sampleRates.map((r) => ({ ...r, currency: 'TMT' })),
            };
          }
          if (path === '/api/brand')
            return { success: true, data: sampleBrands };
          if (path === '/api/prices/brands') {
            return { success: true, data: sampleBrandPriceIds };
          }
          return { success: false };
        }) as unknown as ReturnType<typeof useFetchWithCreds>,
      );

      const actionsRef = createRef<ExportActions | null>();
      const onReadyChange = vi.fn();
      const { rerender } = render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: true,
            version: 1,
            actionsRef,
            onReadyChange,
          }),
        ),
      );

      await waitFor(() =>
        expect(
          screen.getByText(`Prices as of ${formatSavedTime(savedAt)}`),
        ).toBeInTheDocument(),
      );
      expect(onReadyChange).toHaveBeenLastCalledWith(true);
      expect(
        screen.queryByText('Error fetching prices.'),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText('Error fetching exchange rates.'),
      ).not.toBeInTheDocument();
      expect(screen.getByText('1 price in 1 category')).toBeInTheDocument();

      // Connection returns -> flip offline then online (or retry) -> returns to live data.
      networkDown = false;
      rerender(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: false,
            version: 1,
            actionsRef,
            onReadyChange,
          }),
        ),
      );
      rerender(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: true,
            version: 1,
            actionsRef,
            onReadyChange,
          }),
        ),
      );

      await waitFor(() =>
        expect(
          screen.getByText('2 prices in 2 categories'),
        ).toBeInTheDocument(),
      );
      expect(
        screen.queryByText(`Prices as of ${formatSavedTime(savedAt)}`),
      ).not.toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Download' }));
      });
      await waitFor(() => expect(buildBlobSpy).toHaveBeenCalledTimes(1));
      const exportedNames = (
        buildBlobSpy.mock.calls[0][0] as priceListLib.PriceListSection[]
      ).flatMap((s) => s.prices.map((p) => p.name));
      expect(exportedNames).toEqual(['Phone A Live', 'Tablet B Live']);

      errorSpy.mockRestore();
    });

    it('keeps online unsaved block and shows snackbar on a single-endpoint server error even with a saved copy', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      await saveDownloadSnapshot('u1', {
        prices: samplePrices,
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: sampleBrandPriceIds,
        categories: sampleCategories,
        savedAt: Date.now(),
      });

      // Single endpoint (/api/prices) returns server 500 error while rates and brands succeed.
      mockLiveApi({ failPrices: true });

      const actionsRef = makeActionsRef();
      const onReadyChange = vi.fn();
      render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: true,
            online: true,
            version: 1,
            sessionData: {
              prices: samplePrices as SheetPrice[],
              rates: sampleRates,
              categories: sampleCategories,
              savedAt: Date.now(),
            },
            actionsRef,
            onReadyChange,
          }),
        ),
      );

      await waitFor(() =>
        expect(screen.getByText('Error fetching prices.')).toBeInTheDocument(),
      );
      expect(screen.getByText('Save your changes first')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();
      expect(
        screen.getByRole('button', { name: 'Send as mail' }),
      ).toBeDisabled();
      expect(onReadyChange).toHaveBeenLastCalledWith(false);
      errorSpy.mockRestore();
    });

    it('issues at most one retry fetch on reconnect (no duplicate /api/prices on phone or desktop)', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      await saveDownloadSnapshot('u1', {
        prices: samplePrices,
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: sampleBrandPriceIds,
        categories: sampleCategories,
        savedAt: Date.now(),
      });

      let networkDown = true;
      let priceFetches = 0;
      vi.mocked(useFetchWithCreds).mockReturnValue(
        vi.fn(async ({ path }: { path: string }) => {
          if (path === '/api/prices') {
            priceFetches += 1;
            if (networkDown) throw new TypeError('Failed to fetch');
            return { success: true, data: samplePrices };
          }
          if (path === '/api/prices/rate') {
            if (networkDown) throw new TypeError('Failed to fetch');
            return {
              success: true,
              data: sampleRates.map((r) => ({ ...r, currency: 'TMT' })),
            };
          }
          if (path === '/api/brand') {
            if (networkDown) throw new TypeError('Failed to fetch');
            return { success: true, data: sampleBrands };
          }
          if (path === '/api/prices/brands') {
            if (networkDown) throw new TypeError('Failed to fetch');
            return { success: true, data: sampleBrandPriceIds };
          }
          return { success: false };
        }) as unknown as ReturnType<typeof useFetchWithCreds>,
      );

      setNavigatorOnline(false);
      const { unmount } = render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: true,
            version: 1,
            actionsRef: makeActionsRef(),
            onReadyChange: vi.fn(),
          }),
        ),
      );

      // Initial mount attempt while browser is offline fails once.
      await waitFor(() => expect(priceFetches).toBe(1));

      // Reconnect via window 'online' -> must trigger exactly ONE retry, not two.
      networkDown = false;
      setNavigatorOnline(true);
      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
      await waitFor(() => expect(priceFetches).toBe(2));
      // Flush microtasks/effects to confirm no second duplicate retry fires.
      await act(async () => {
        await Promise.resolve();
      });
      expect(priceFetches).toBe(2);
      unmount();

      // Desktop (with sessionData): online transition does NOT call retry before version bumps.
      priceFetches = 0;
      networkDown = true;
      setNavigatorOnline(false);
      const { rerender } = render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: false,
            version: 1,
            sessionData: {
              prices: samplePrices as SheetPrice[],
              rates: sampleRates,
              categories: sampleCategories,
              savedAt: Date.now(),
            },
            actionsRef: makeActionsRef(),
            onReadyChange: vi.fn(),
          }),
        ),
      );
      await waitFor(() => expect(priceFetches).toBe(1));

      networkDown = false;
      setNavigatorOnline(true);
      rerender(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: true,
            version: 1,
            sessionData: {
              prices: samplePrices as SheetPrice[],
              rates: sampleRates,
              categories: sampleCategories,
              savedAt: Date.now(),
            },
            actionsRef: makeActionsRef(),
            onReadyChange: vi.fn(),
          }),
        ),
      );
      await act(async () => {
        await Promise.resolve();
      });
      expect(priceFetches).toBe(1);

      // Once desktop session bumps version, exactly one fetch occurs.
      rerender(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: true,
            version: 2,
            sessionData: {
              prices: samplePrices as SheetPrice[],
              rates: sampleRates,
              categories: sampleCategories,
              savedAt: Date.now(),
            },
            actionsRef: makeActionsRef(),
            onReadyChange: vi.fn(),
          }),
        ),
      );
      await waitFor(() => expect(priceFetches).toBe(2));

      errorSpy.mockRestore();
    });

    it('shows priceSheetNeedsInternet offline when there is no saved copy', async () => {
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      setNavigatorOnline(false);
      vi.mocked(useUserContext).mockReturnValue({
        user: undefined,
        setUser: vi.fn(),
        accessToken: undefined,
        setAccessToken: vi.fn(),
        isLoading: false,
      });

      const actionsRef = createRef<ExportActions | null>();
      render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: false,
            version: 0,
            actionsRef,
            onReadyChange: vi.fn(),
          }),
        ),
      );

      await waitFor(() =>
        expect(screen.getByText('Needs internet')).toBeInTheDocument(),
      );
      expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();
      expect(
        screen.getByRole('button', { name: 'Send as mail' }),
      ).toBeDisabled();
    });
  });

  describe('3. Unsaved and queued edits', () => {
    it('blocks online with priceSheetSaveFirst, but offline includes unsaved/queued session edits via applyPatch', async () => {
      const p1 = samplePrices[0] as SheetPrice;
      const p2 = samplePrices[1] as SheetPrice;
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      await saveDownloadSnapshot('u1', {
        prices: [p1, p2],
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: sampleBrandPriceIds,
        categories: sampleCategories,
        savedAt: Date.now(),
      });

      const edits: SheetEdits = {
        p1: {
          id: 'p1',
          base: baseOf(p1),
          patch: {
            name: 'Phone A Edited',
            price: '15',
            priceInTmt: '375',
            dollarRateId: 2,
          },
          queued: true,
        },
        p2: {
          id: 'p2',
          base: baseOf(p2),
          patch: {
            isOutOfStock: true,
          },
        },
      };

      mockLiveApi({ prices: [p1, p2] });
      const actionsRef = createRef<ExportActions | null>();
      const onReadyChange = vi.fn();

      const { rerender } = render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: true,
            online: true,
            version: 1,
            edits,
            actionsRef,
            onReadyChange,
          }),
        ),
      );

      await waitFor(() => expect(onReadyChange).toHaveBeenLastCalledWith(true));

      // Online: still blocked by Save your changes first.
      expect(screen.getByText('Save your changes first')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();

      // Offline: not blocked, and edits are applied to exported prices.
      setNavigatorOnline(false);
      rerender(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: true,
            online: false,
            version: 1,
            edits,
            actionsRef,
            onReadyChange,
          }),
        ),
      );

      await waitFor(() =>
        expect(
          screen.queryByText('Save your changes first'),
        ).not.toBeInTheDocument(),
      );
      // p2 was marked out of stock, so only p1 is counted when includeOutOfStock is off.
      expect(screen.getByText('1 price in 1 category')).toBeInTheDocument();

      const downloadBtn = screen.getByRole('button', { name: 'Download' });
      expect(downloadBtn).toBeEnabled();
      await act(async () => {
        fireEvent.click(downloadBtn);
      });

      await waitFor(() => expect(buildBlobSpy).toHaveBeenCalledTimes(1));
      const sections = buildBlobSpy.mock
        .calls[0][0] as priceListLib.PriceListSection[];
      expect(sections).toHaveLength(1);
      expect(sections[0].prices[0]).toMatchObject({
        id: 'p1',
        name: 'Phone A Edited',
        price: '15',
        priceInTmt: '375',
        dollarRateId: 2,
      });
    });

    it('applies edits loaded from IndexedDB store when edits prop is not passed (phone / standalone)', async () => {
      const p1 = samplePrices[0] as SheetPrice;
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      await saveDownloadSnapshot('u1', {
        prices: [p1],
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: { 'brand-1': ['p1'] },
        categories: sampleCategories,
        savedAt: Date.now(),
      });

      const store = await openStore('u1');
      await store.saveEdits(
        {},
        {
          p1: {
            id: 'p1',
            base: baseOf(p1),
            patch: { name: 'Phone From Store', price: '19', priceInTmt: '380' },
            queued: true,
          },
        },
      );
      store.close();

      setNavigatorOnline(false);
      vi.mocked(useUserContext).mockReturnValue({
        user: undefined,
        setUser: vi.fn(),
        accessToken: undefined,
        setAccessToken: vi.fn(),
        isLoading: false,
      });

      const actionsRef = createRef<ExportActions | null>();
      const onReadyChange = vi.fn();
      render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: true,
            online: false,
            version: 0,
            actionsRef,
            onReadyChange,
          }),
        ),
      );

      await waitFor(() => expect(onReadyChange).toHaveBeenLastCalledWith(true));
      expect(
        screen.queryByText('Save your changes first'),
      ).not.toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Download' }));
      });
      await waitFor(() => expect(buildBlobSpy).toHaveBeenCalledTimes(1));
      const sections = buildBlobSpy.mock
        .calls[0][0] as priceListLib.PriceListSection[];
      expect(sections[0].prices[0]).toMatchObject({
        id: 'p1',
        name: 'Phone From Store',
        price: '19',
        priceInTmt: '380',
      });
    });
  });

  describe('4. Chunk preloading on desktop, SheetSidebar offline, and PhoneSheet offline setup', () => {
    it('desktop preloads DownloadPanel, caches brands in background without extra /api/prices, and Download works offline even if Download tab was never opened online', async () => {
      const fetchMock = mockLiveApi();
      setPhoneViewport(false);

      render(wrapIntl(React.createElement(PriceSheet)));

      // First keepOfflineCopy is from useSheetSession; second is after import('./DownloadPanel').
      await waitFor(() => expect(keepOfflineCopy).toHaveBeenCalledTimes(2));

      // Background brand fetch saved brands without making a second /api/prices request.
      await waitFor(async () => {
        const saved = await loadDownloadSnapshot('u1');
        expect(saved?.brands.map((b) => b.name)).toEqual(['Apple', 'Samsung']);
        expect(saved?.brandPriceIds).toEqual(sampleBrandPriceIds);
      });
      const pricesGets = fetchMock.mock.calls.filter(
        ([{ path }]) => path === '/api/prices',
      );
      expect(pricesGets).toHaveLength(1);

      // Go offline without ever having opened the Download tab online.
      setNavigatorOnline(false);
      await act(async () => {
        window.dispatchEvent(new Event('offline'));
      });

      // Open Download tab offline -> Download works in both category and brand modes.
      const sidebar = within(screen.getByRole('complementary'));
      fireEvent.click(sidebar.getByRole('tab', { name: 'Download' }));

      const downloadBtn = await sidebar.findByRole('button', {
        name: 'Download',
      });
      await waitFor(() => expect(downloadBtn).toBeEnabled());

      await act(async () => {
        fireEvent.click(downloadBtn);
      });
      await waitFor(() => expect(buildBlobSpy).toHaveBeenCalledTimes(1));

      fireEvent.click(sidebar.getByRole('button', { name: 'By brand' }));
      expect(sidebar.getByText('2 prices in 2 brands')).toBeInTheDocument();
    });

    it('desktop category-mode Download still works offline when Download tab was never opened online and background brand fetch failed', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockLiveApi({ failBrands: 'network' });
      setPhoneViewport(false);

      render(wrapIntl(React.createElement(PriceSheet)));

      await waitFor(() => expect(keepOfflineCopy).toHaveBeenCalledTimes(2));

      // Go offline without ever opening Download tab and with no saved brands.
      setNavigatorOnline(false);
      await act(async () => {
        window.dispatchEvent(new Event('offline'));
      });

      const sidebar = within(screen.getByRole('complementary'));
      fireEvent.click(sidebar.getByRole('tab', { name: 'Download' }));

      const downloadBtn = await sidebar.findByRole('button', {
        name: 'Download',
      });
      await waitFor(() => expect(downloadBtn).toBeEnabled());
      expect(sidebar.getByText('2 prices in 2 categories')).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(downloadBtn);
      });
      await waitFor(() => expect(buildBlobSpy).toHaveBeenCalledTimes(1));
      errorSpy.mockRestore();
    });

    it('SheetSidebar mounts DownloadPanel on the Download tab even when offline', async () => {
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      await saveDownloadSnapshot('u1', {
        prices: samplePrices,
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: sampleBrandPriceIds,
        categories: sampleCategories,
        savedAt: Date.now(),
      });

      setNavigatorOnline(false);
      vi.mocked(useUserContext).mockReturnValue({
        user: undefined,
        setUser: vi.fn(),
        accessToken: undefined,
        setAccessToken: vi.fn(),
        isLoading: false,
      });

      const exportActionsRef = makeActionsRef();
      const onDownloadReadyChange = vi.fn();

      render(
        wrapIntl(
          React.createElement(SheetSidebar, {
            tab: 'download' as SidebarTab,
            onTabChange: vi.fn(),
            rates: sampleRates,
            labels: {
              no: 'No',
              name: 'Name',
              tmt: 'MANAT',
              usd: 'USD',
              tkm: 'TKM',
              rate: 'Kurs',
              display: 'Display',
              sale: 'Sale',
              category: 'Category',
              outOfStock: 'Out of stock',
            },
            hidden: new Set<SheetColumnId>(),
            onToggleColumn: vi.fn(),
            online: false,
            unsaved: false,
            version: 0,
            edits: {},
            exportActionsRef,
            onDownloadReadyChange,
            onAddRate: vi.fn(),
            onRenameRate: vi.fn(),
          }),
        ),
      );

      await waitFor(() =>
        expect(onDownloadReadyChange).toHaveBeenLastCalledWith(true),
      );
      expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled();
    });

    it('SheetSidebar shows Needs internet when offline with no saved copy', () => {
      setNavigatorOnline(false);
      vi.mocked(useUserContext).mockReturnValue({
        user: undefined,
        setUser: vi.fn(),
        accessToken: undefined,
        setAccessToken: vi.fn(),
        isLoading: false,
      });

      render(
        wrapIntl(
          React.createElement(SheetSidebar, {
            tab: 'download' as SidebarTab,
            onTabChange: vi.fn(),
            rates: sampleRates,
            labels: {
              no: 'No',
              name: 'Name',
              tmt: 'MANAT',
              usd: 'USD',
              tkm: 'TKM',
              rate: 'Kurs',
              display: 'Display',
              sale: 'Sale',
              category: 'Category',
              outOfStock: 'Out of stock',
            },
            hidden: new Set<SheetColumnId>(),
            onToggleColumn: vi.fn(),
            online: false,
            unsaved: false,
            version: 0,
            edits: {},
            exportActionsRef: makeActionsRef(),
            onDownloadReadyChange: vi.fn(),
            onAddRate: vi.fn(),
            onRenameRate: vi.fn(),
          }),
        ),
      );

      expect(screen.getByText('Needs internet')).toBeInTheDocument();
    });

    it('PhoneSheet writes owner and calls keepOfflineCopy for staff, and skips both for non-staff', async () => {
      mockLiveApi();
      setPhoneViewport(true);

      const { unmount } = render(wrapIntl(React.createElement(PriceSheet)));

      await waitFor(() => {
        expect(readOwner()).toEqual({ id: 'u1', grade: 'ADMIN' });
        expect(keepOfflineCopy).toHaveBeenCalledTimes(1);
      });
      unmount();

      // Non-staff user must NOT get writeOwner or keepOfflineCopy, and existing data is cleared.
      vi.mocked(keepOfflineCopy).mockClear();
      setRefreshCookie('c1', 'USER');
      vi.mocked(useUserContext).mockReturnValue({
        user: { id: 'c1', grade: 'USER' } as never,
        setUser: vi.fn(),
        accessToken: 'tok-c',
        setAccessToken: vi.fn(),
        isLoading: false,
      });

      render(wrapIntl(React.createElement(PriceSheet)));

      await waitFor(() => expect(readOwner()).toBeNull());
      expect(keepOfflineCopy).not.toHaveBeenCalled();
    });

    it('PhoneSheet works after reloading offline (category and brand mode) and recovers live data when back online', async () => {
      const savedAt = new Date().setHours(14, 20, 0, 0);
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      await saveDownloadSnapshot('u1', {
        prices: samplePrices,
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: sampleBrandPriceIds,
        categories: sampleCategories,
        savedAt,
      });

      setPhoneViewport(true);
      setNavigatorOnline(false);

      let currentUser: { id: string; grade: string } | undefined;
      let currentToken: string | undefined;
      const setUserMock = vi.fn((next: { id: string; grade: string }) => {
        currentUser = next;
      });
      const setAccessTokenMock = vi.fn((next: string) => {
        currentToken = next;
      });
      vi.mocked(useUserContext).mockImplementation(
        () =>
          ({
            user: currentUser,
            setUser: setUserMock,
            accessToken: currentToken,
            setAccessToken: setAccessTokenMock,
            isLoading: false,
          }) as unknown as ReturnType<typeof useUserContext>,
      );

      let currentCategories: ExtendedCategory[] = [];
      const setCategoriesMock: React.Dispatch<
        React.SetStateAction<ExtendedCategory[]>
      > = vi.fn((next) => {
        currentCategories =
          typeof next === 'function' ? next(currentCategories) : next;
      });
      vi.mocked(useCategoryContext).mockImplementation(() => ({
        categories: currentCategories,
        setCategories: setCategoriesMock,
        setSelectedCategoryId: vi.fn(),
      }));

      const livePrices = [
        ...samplePrices,
        makePrice('p3', { name: 'Phone C Live', categoryId: 'cat-1' }),
      ];
      mockLiveApi({ prices: livePrices });

      const globalFetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        json: async () => ({
          success: true,
          data: {
            accessToken: 'recovered-phone-tok',
            user: { id: 'u1', grade: 'ADMIN' },
          },
        }),
      } as Response);

      const { rerender } = render(wrapIntl(React.createElement(PriceSheet)));

      await waitFor(() =>
        expect(
          screen.getByText(`Prices as of ${formatSavedTime(savedAt)}`),
        ).toBeInTheDocument(),
      );
      expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled();

      // Switch to brand mode offline and verify saved brands work.
      fireEvent.click(screen.getByRole('button', { name: 'By brand' }));
      expect(screen.getByText('2 prices in 2 brands')).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Download' }));
      });
      await waitFor(() => expect(buildBlobSpy).toHaveBeenCalledTimes(1));

      // Come back online -> PhoneSheet recovers session via /api/user -> returns to live data.
      setNavigatorOnline(true);
      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });

      await waitFor(() =>
        expect(globalFetchSpy).toHaveBeenCalledWith(
          '/api/user',
          expect.objectContaining({ method: 'GET', credentials: 'include' }),
        ),
      );
      await waitFor(() =>
        expect(setAccessTokenMock).toHaveBeenCalledWith('recovered-phone-tok'),
      );

      rerender(wrapIntl(React.createElement(PriceSheet)));

      await waitFor(() =>
        expect(
          screen.queryByText(`Prices as of ${formatSavedTime(savedAt)}`),
        ).not.toBeInTheDocument(),
      );
    });
  });

  describe('5. Ownership checks on sign-out and user switching', () => {
    it('never shows User A saved copy when signed out or when refresh cookie belongs to User B', async () => {
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      await saveDownloadSnapshot('u1', {
        prices: [makePrice('secret', { name: 'User A Secret Price' })],
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: { 'brand-1': ['secret'] },
        categories: sampleCategories,
        savedAt: Date.now(),
      });

      setNavigatorOnline(false);
      vi.mocked(useUserContext).mockReturnValue({
        user: undefined,
        setUser: vi.fn(),
        accessToken: undefined,
        setAccessToken: vi.fn(),
        isLoading: false,
      });

      // Signed out (no refresh cookie).
      setRefreshCookie(false);
      const { unmount } = render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: false,
            version: 0,
            actionsRef: makeActionsRef(),
            onReadyChange: vi.fn(),
          }),
        ),
      );
      expect(screen.getByText('Needs internet')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();
      unmount();

      // Switched to User B (cookie is u2 while localStorage still says u1).
      setRefreshCookie('u2', 'ADMIN');
      render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: false,
            version: 0,
            actionsRef: makeActionsRef(),
            onReadyChange: vi.fn(),
          }),
        ),
      );
      expect(screen.getByText('Needs internet')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();
    });

    it('clears loaded offline data if the user signs out in another tab', async () => {
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      await saveDownloadSnapshot('u1', {
        prices: samplePrices,
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: sampleBrandPriceIds,
        categories: sampleCategories,
        savedAt: Date.now(),
      });

      setNavigatorOnline(false);
      vi.mocked(useUserContext).mockReturnValue({
        user: undefined,
        setUser: vi.fn(),
        accessToken: undefined,
        setAccessToken: vi.fn(),
        isLoading: false,
      });

      const actionsRef = makeActionsRef();
      const onReadyChange = vi.fn();
      render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: false,
            version: 0,
            actionsRef,
            onReadyChange,
          }),
        ),
      );

      await waitFor(() => expect(onReadyChange).toHaveBeenLastCalledWith(true));
      expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled();

      // Sign out in another tab and return focus to this tab.
      setRefreshCookie(false);
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });

      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled(),
      );
      await act(async () => {
        await actionsRef.current?.download();
      });
      expect(buildBlobSpy).not.toHaveBeenCalled();
    });

    it('clears online data, blocks export, and redirects PhoneSheet when signed out in another tab', async () => {
      mockLiveApi();
      setPhoneViewport(true);
      const replaceSpy = vi.spyOn(mockRouter, 'replace');

      const { unmount } = render(wrapIntl(React.createElement(PriceSheet)));

      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled(),
      );

      // Sign out in another tab and return to the phone tab.
      setRefreshCookie(false);
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });

      await waitFor(() =>
        expect(replaceSpy).toHaveBeenCalledWith('/user/signin'),
      );
      expect(
        screen.queryByRole('button', { name: 'Download' }),
      ).not.toBeInTheDocument();
      unmount();

      // Also verify DownloadPanel directly blocks online export if cookie disappears before click.
      setRefreshCookie('u1', 'ADMIN');
      const actionsRef = makeActionsRef();
      const onReadyChange = vi.fn();
      render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: true,
            version: 1,
            actionsRef,
            onReadyChange,
          }),
        ),
      );
      await waitFor(() => expect(onReadyChange).toHaveBeenLastCalledWith(true));

      setRefreshCookie(false);
      await act(async () => {
        await actionsRef.current?.download();
      });
      expect(buildBlobSpy).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled(),
      );
    });

    it('does not re-create the database when sign-out races with an in-flight or queued saveDownloadSnapshot', async () => {
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      const snap: DownloadSnapshot = {
        prices: samplePrices,
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: sampleBrandPriceIds,
        categories: sampleCategories,
        savedAt: Date.now(),
      };

      // Queue two writes and immediately sign out via clearSheetData.
      const w1 = saveDownloadSnapshot('u1', snap);
      const w2 = saveDownloadSnapshot('u1', snap);
      const cleared = clearSheetData();

      await Promise.all([w1, w2, cleared]);

      expect(readOwner()).toBeNull();
      expect(fakeIdb.hasDatabase('price-sheet-u1')).toBe(false);

      // Cross-tab sign-out while live fetch is in flight must not create DB either.
      let resolvePrices!: (v: { success: boolean; data: Prices[] }) => void;
      vi.mocked(useFetchWithCreds).mockReturnValue(
        vi.fn(async ({ path }: { path: string }) => {
          if (path === '/api/prices') {
            return new Promise((resolve) => {
              resolvePrices = resolve;
            });
          }
          if (path === '/api/prices/rate') {
            return {
              success: true,
              data: sampleRates.map((r) => ({ ...r, currency: 'TMT' })),
            };
          }
          if (path === '/api/brand') {
            return { success: true, data: sampleBrands };
          }
          if (path === '/api/prices/brands') {
            return { success: true, data: sampleBrandPriceIds };
          }
          return { success: false };
        }) as unknown as ReturnType<typeof useFetchWithCreds>,
      );

      setRefreshCookie('u1', 'ADMIN');
      render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: true,
            version: 1,
            actionsRef: makeActionsRef(),
            onReadyChange: vi.fn(),
          }),
        ),
      );

      // Sign out in another tab BEFORE /api/prices resolves.
      setRefreshCookie(false);
      await act(async () => {
        resolvePrices({ success: true, data: samplePrices });
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(fakeIdb.hasDatabase('price-sheet-u1')).toBe(false);
    });

    it('deletes the database after sign-out even when a pending download-snapshot write outlasts CLEAR_TIMEOUT_MS', async () => {
      vi.useFakeTimers();
      try {
        writeOwner({ id: 'u1', grade: 'ADMIN' });
        const snap: DownloadSnapshot = {
          prices: samplePrices,
          rates: sampleRates,
          brands: sampleBrands,
          brandPriceIds: sampleBrandPriceIds,
          categories: sampleCategories,
          savedAt: Date.now(),
        };

        let completeSlowWrite: (() => void) | null = null;
        fakeIdb.setNextWriteHook((complete) => {
          completeSlowWrite = complete;
        });

        const pendingWrite = saveDownloadSnapshot('u1', snap);
        // Let openDatabaseForWrite + transaction creation microtasks run.
        await vi.advanceTimersByTimeAsync(0);
        expect(completeSlowWrite).not.toBeNull();
        expect(fakeIdb.hasDatabase('price-sheet-u1')).toBe(true);

        let clearedResolved = false;
        const cleared = clearSheetData().then(() => {
          clearedResolved = true;
        });

        // Timeout resolves the returned promise at 2s without blocking sign-out.
        await vi.advanceTimersByTimeAsync(1999);
        expect(clearedResolved).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await cleared;
        expect(clearedResolved).toBe(true);
        expect(readOwner()).toBeNull();
        expect(fakeIdb.hasDatabase('price-sheet-u1')).toBe(true);

        // Once the slow write finally settles, deleteDatabase must still run.
        completeSlowWrite!();
        await pendingWrite;
        await vi.advanceTimersByTimeAsync(0);
        expect(fakeIdb.hasDatabase('price-sheet-u1')).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('6. Server session rejection (401) vs server error (500) vs unreachable', () => {
    it('desktop blocks Download/Mail and serves no saved data after /api/user returns 401, even if later offline, while 500 is not a rejection', async () => {
      const savedAt = new Date().setHours(10, 15, 0, 0);
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      const store = await openStore('u1');
      await store.saveSnapshot({
        prices: samplePrices as SheetPrice[],
        rates: sampleRates,
        categories: sampleCategories,
        savedAt,
      });
      store.close();
      await saveDownloadSnapshot('u1', {
        prices: samplePrices,
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: sampleBrandPriceIds,
        categories: sampleCategories,
        savedAt,
      });

      setPhoneViewport(false);
      setNavigatorOnline(true);
      vi.mocked(useUserContext).mockReturnValue({
        user: undefined,
        setUser: vi.fn(),
        accessToken: undefined,
        setAccessToken: vi.fn(),
        isLoading: false,
      });

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        status: 401,
        json: async () => ({
          success: false,
          message: 'Unauthorized: Refresh token expired',
        }),
      } as Response);

      const { unmount } = render(wrapIntl(React.createElement(PriceSheet)));

      // Grid stays up and shows the sign-in banner as before.
      await waitFor(() =>
        expect(
          screen.getByText(enMessages.priceSheetSignIn),
        ).toBeInTheDocument(),
      );

      // Open Download tab -> no saved data served, Download & Mail blocked.
      const sidebar = within(screen.getByRole('complementary'));
      fireEvent.click(sidebar.getByRole('tab', { name: 'Download' }));

      const downloadBtn = await sidebar.findByRole('button', {
        name: 'Download',
      });
      const mailBtn = sidebar.getByRole('button', { name: 'Send as mail' });
      expect(downloadBtn).toBeDisabled();
      expect(mailBtn).toBeDisabled();
      expect(
        sidebar.queryByText(`Prices as of ${formatSavedTime(savedAt)}`),
      ).not.toBeInTheDocument();
      expect(sidebar.getByText('0 prices in 0 categories')).toBeInTheDocument();

      // Going offline afterwards must still not unlock saved data.
      setNavigatorOnline(false);
      await act(async () => {
        window.dispatchEvent(new Event('offline'));
      });
      expect(downloadBtn).toBeDisabled();
      expect(mailBtn).toBeDisabled();
      expect(buildBlobSpy).not.toHaveBeenCalled();
      expect(assignSpy).not.toHaveBeenCalled();
      unmount();

      // A 500 server error from /api/user is NOT a session rejection.
      setNavigatorOnline(true);
      fetchSpy.mockResolvedValue({
        status: 500,
        json: async () => ({
          success: false,
          message: 'Database connection error',
        }),
      } as Response);

      render(wrapIntl(React.createElement(PriceSheet)));
      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
      await act(async () => {
        await Promise.resolve();
      });
      expect(
        screen.queryByText(enMessages.priceSheetSignIn),
      ).not.toBeInTheDocument();

      const sidebarAfter500 = within(screen.getByRole('complementary'));
      fireEvent.click(sidebarAfter500.getByRole('tab', { name: 'Download' }));
      const downloadAfter500 = await sidebarAfter500.findByRole('button', {
        name: 'Download',
      });
      await waitFor(() => expect(downloadAfter500).toBeEnabled());
    });

    it('DownloadPanel does not serve saved data when authMiddleware returns 401 on live endpoints', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const savedAt = new Date().setHours(10, 30, 0, 0);
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      await saveDownloadSnapshot('u1', {
        prices: samplePrices,
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: sampleBrandPriceIds,
        categories: sampleCategories,
        savedAt,
      });

      // authMiddleware.ts returns { message: 'Unauthorized: ...' } without `success`.
      vi.mocked(useFetchWithCreds).mockReturnValue(
        vi.fn(async ({ path }: { path: string }) => {
          if (path === '/api/brand') {
            return { success: true, data: sampleBrands };
          }
          return { message: 'Unauthorized: Refresh token expired' };
        }) as unknown as ReturnType<typeof useFetchWithCreds>,
      );

      const onUnauthorized = vi.fn();
      const onReadyChange = vi.fn();
      const actionsRef = makeActionsRef();
      render(
        wrapIntl(
          React.createElement(DownloadPanel, {
            unsaved: false,
            online: true,
            version: 1,
            onUnauthorized,
            actionsRef,
            onReadyChange,
          }),
        ),
      );

      await waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1));
      expect(
        screen.queryByText(`Prices as of ${formatSavedTime(savedAt)}`),
      ).not.toBeInTheDocument();
      expect(screen.getByText('0 prices in 0 categories')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();
      expect(
        screen.getByRole('button', { name: 'Send as mail' }),
      ).toBeDisabled();
      expect(onReadyChange).not.toHaveBeenCalledWith(true);

      await act(async () => {
        await actionsRef.current?.download();
        await actionsRef.current?.mail();
      });
      expect(buildBlobSpy).not.toHaveBeenCalled();
      expect(assignSpy).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('PhoneSheet redirects to /user/signin and serves no saved data on 401, but keeps saved copy on 500 or unreachable server', async () => {
      const savedAt = new Date().setHours(12, 0, 0, 0);
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      await saveDownloadSnapshot('u1', {
        prices: samplePrices,
        rates: sampleRates,
        brands: sampleBrands,
        brandPriceIds: sampleBrandPriceIds,
        categories: sampleCategories,
        savedAt,
      });

      setPhoneViewport(true);
      setNavigatorOnline(true);
      vi.mocked(useUserContext).mockReturnValue({
        user: undefined,
        setUser: vi.fn(),
        accessToken: undefined,
        setAccessToken: vi.fn(),
        isLoading: false,
      });

      const replaceSpy = vi.spyOn(mockRouter, 'replace');

      // 1. Server returns 401 -> redirects to /user/signin, no saved copy served.
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        status: 401,
        json: async () => ({
          success: false,
          message: 'Unauthorized: Refresh token expired',
        }),
      } as Response);

      const { unmount: unmount401 } = render(
        wrapIntl(React.createElement(PriceSheet)),
      );
      await waitFor(() =>
        expect(replaceSpy).toHaveBeenCalledWith('/user/signin'),
      );
      expect(
        screen.queryByRole('button', { name: 'Download' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Send as mail' }),
      ).not.toBeInTheDocument();
      expect(readOwner()).toEqual({ id: 'u1', grade: 'ADMIN' });
      unmount401();

      // 2. Server returns 500 -> NOT a rejection, does not redirect.
      replaceSpy.mockClear();
      fetchSpy.mockResolvedValue({
        status: 500,
        json: async () => ({
          success: false,
          message: 'Internal server error',
        }),
      } as Response);

      const { unmount: unmount500 } = render(
        wrapIntl(React.createElement(PriceSheet)),
      );
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled(),
      );
      expect(replaceSpy).not.toHaveBeenCalled();
      unmount500();

      // 3. navigator.onLine is true but server is unreachable -> saved copy keeps working.
      replaceSpy.mockClear();
      fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'));

      const { unmount: unmountUnreachable } = render(
        wrapIntl(React.createElement(PriceSheet)),
      );
      await waitFor(() =>
        expect(
          screen.getByText(`Prices as of ${formatSavedTime(savedAt)}`),
        ).toBeInTheDocument(),
      );
      expect(replaceSpy).not.toHaveBeenCalled();
      const downloadBtn = screen.getByRole('button', { name: 'Download' });
      expect(downloadBtn).toBeEnabled();
      await act(async () => {
        fireEvent.click(downloadBtn);
      });
      await waitFor(() => expect(buildBlobSpy).toHaveBeenCalledTimes(1));
      unmountUnreachable();
    });
  });
});
