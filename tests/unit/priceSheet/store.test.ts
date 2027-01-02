/* eslint-disable default-param-last */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearSheetData,
  countUnsentEdits,
  openStore,
  readOwner,
  writeOwner,
  type SheetSnapshot,
} from '@/pages/admin/prices/sheet/store';
import type { SheetEdit, SheetEdits } from '@/pages/admin/prices/sheet/types';

interface RecordedOp {
  type: 'put' | 'delete';
  storeName: string;
  key?: unknown;
  value?: unknown;
}

interface RecordedTx {
  storeName: string;
  mode: IDBTransactionMode;
  options?: IDBTransactionOptions;
  ops: RecordedOp[];
}

interface FakeStoreDef {
  keyPath: string | null;
  records: Map<string, unknown>;
}

interface FakeDbData {
  version: number;
  stores: Map<string, FakeStoreDef>;
}

type TxCompletionHook = (
  txInfo: RecordedTx,
  controls: {
    complete: () => void;
    fail: (err?: Error) => void;
    abort: (err?: Error) => void;
  },
) => void;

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

interface FakeOpenHandle {
  close: () => void;
  onversionchange: (() => void) | null;
  closed: boolean;
}

function createFakeIndexedDB() {
  const databases = new Map<string, FakeDbData>();
  const openDbs = new Map<string, Set<FakeOpenHandle>>();
  const recordedTxs: RecordedTx[] = [];
  let nextTxHook: TxCompletionHook | null = null;
  let deleteMode: 'success' | 'blocked' | 'error' | 'hang' | 'throw' =
    'success';

  function cloneValue<T>(value: T): T {
    return structuredClone(value);
  }

  function makeStoreNames(stores: Map<string, FakeStoreDef>) {
    return {
      contains(name: string): boolean {
        return stores.has(name);
      },
    };
  }

  function createDatabaseHandle(name: string, dbData: FakeDbData) {
    let closed = false;

    const handle = {
      name,
      get version() {
        return dbData.version;
      },
      get objectStoreNames() {
        return makeStoreNames(dbData.stores);
      },
      get closed() {
        return closed;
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
      transaction(
        storeName: string,
        mode: IDBTransactionMode = 'readonly',
        options?: IDBTransactionOptions,
      ) {
        if (closed) {
          throw new Error('Database connection is closed');
        }
        const storeDef = dbData.stores.get(storeName);
        if (!storeDef) {
          throw new Error(`Object store not found: ${storeName}`);
        }

        const txInfo: RecordedTx = {
          storeName,
          mode,
          options,
          ops: [],
        };
        if (mode === 'readwrite') {
          recordedTxs.push(txInfo);
        }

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
                const req: {
                  result: unknown;
                  error: Error | null;
                  onsuccess: (() => void) | null;
                  onerror: (() => void) | null;
                } = {
                  result: undefined,
                  error: null,
                  onsuccess: null,
                  onerror: null,
                };
                queueMicrotask(() => {
                  const raw = storeDef.records.get(key);
                  req.result = raw === undefined ? undefined : cloneValue(raw);
                  req.onsuccess?.();
                });
                return req;
              },
              getAll() {
                const req: {
                  result: unknown;
                  error: Error | null;
                  onsuccess: (() => void) | null;
                  onerror: (() => void) | null;
                } = {
                  result: undefined,
                  error: null,
                  onsuccess: null,
                  onerror: null,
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
                const req: {
                  result: unknown;
                  error: Error | null;
                  onsuccess: (() => void) | null;
                  onerror: (() => void) | null;
                } = {
                  result: undefined,
                  error: null,
                  onsuccess: null,
                  onerror: null,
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
                if (!key) {
                  throw new Error('Missing key for put');
                }
                const copy = cloneValue(value);
                pendingStaged.set(key, copy);
                txInfo.ops.push({
                  type: 'put',
                  storeName,
                  key,
                  value: copy,
                });
                return {};
              },
              delete(key: string) {
                pendingStaged.delete(key);
                txInfo.ops.push({ type: 'delete', storeName, key });
                return {};
              },
            };
          },
        };

        if (mode === 'readwrite') {
          const hook = nextTxHook;
          nextTxHook = null;

          const controls = {
            complete() {
              storeDef.records = pendingStaged;
              tx.oncomplete?.();
            },
            fail(err?: Error) {
              tx.error = err ?? new Error('Simulated IDB error');
              tx.onerror?.();
            },
            abort(err?: Error) {
              tx.error = err ?? new Error('Simulated IDB abort');
              tx.onabort?.();
            },
          };

          queueMicrotask(() => {
            if (hook) {
              hook(txInfo, controls);
            } else {
              controls.complete();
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

    if (!openDbs.has(name)) {
      openDbs.set(name, new Set());
    }
    openDbs.get(name)?.add(handle);
    return handle;
  }

  const factory = {
    open(name: string, version = 1) {
      const req: {
        result: unknown;
        error: Error | null;
        transaction: { abort: () => void } | null;
        onupgradeneeded:
          | ((event: { oldVersion: number; newVersion: number }) => void)
          | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = {
        result: null,
        error: null,
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };

      queueMicrotask(() => {
        const existing = databases.get(name);
        const oldVersion = existing ? existing.version : 0;

        if (!existing || existing.version < version) {
          const working: FakeDbData = existing
            ? {
                version,
                stores: new Map(existing.stores),
              }
            : {
                version,
                stores: new Map(),
              };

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

        const dbHandle = createDatabaseHandle(name, existing);
        req.result = dbHandle;
        req.onsuccess?.();
      });

      return req;
    },

    deleteDatabase(name: string) {
      if (deleteMode === 'throw') {
        throw new Error('deleteDatabase threw');
      }

      const req: {
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = {
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };

      queueMicrotask(() => {
        const connections = Array.from(openDbs.get(name) ?? []);
        connections.forEach((conn) => {
          conn.onversionchange?.();
        });

        if (deleteMode === 'hang') {
          return;
        }
        if (deleteMode === 'blocked') {
          req.onblocked?.();
          return;
        }
        if (deleteMode === 'error') {
          req.onerror?.();
          return;
        }
        databases.delete(name);
        req.onsuccess?.();
      });

      return req;
    },
  };

  return {
    factory: factory as unknown as IDBFactory,
    hasDatabase: (name: string) => databases.has(name),
    getOpenConnections: (name: string) => openDbs.get(name)?.size ?? 0,
    getRecordedTxs: () => recordedTxs,
    clearRecordedTxs: () => {
      recordedTxs.length = 0;
    },
    setNextTxHook: (hook: TxCompletionHook | null) => {
      nextTxHook = hook;
    },
    setDeleteMode: (
      mode: 'success' | 'blocked' | 'error' | 'hang' | 'throw',
    ) => {
      deleteMode = mode;
    },
  };
}

function makeEdit(id: string, name: string): SheetEdit {
  return {
    id,
    base: {
      name: `Base ${id}`,
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: null,
      salePriceTmt: null,
      categoryId: null,
      dollarRateId: 1,
      isOutOfStock: false,
    },
    patch: { name },
  };
}

describe('priceSheet store', () => {
  let fakeIdb: ReturnType<typeof createFakeIndexedDB>;
  let fakeStorage: FakeMemoryStorage;

  beforeEach(() => {
    fakeIdb = createFakeIndexedDB();
    fakeStorage = new FakeMemoryStorage();
    vi.stubGlobal('indexedDB', fakeIdb.factory);
    vi.stubGlobal('localStorage', fakeStorage);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('owner helpers', () => {
    it('reads and writes owner under priceSheetOwner', () => {
      expect(readOwner()).toBeNull();

      writeOwner({ id: 'u1', grade: 'ADMIN' });
      expect(fakeStorage.getItem('priceSheetOwner')).toBe(
        JSON.stringify({ id: 'u1', grade: 'ADMIN' }),
      );
      expect(readOwner()).toEqual({ id: 'u1', grade: 'ADMIN' });
    });

    it('returns null on malformed JSON or throwing storage', () => {
      fakeStorage.setItem('priceSheetOwner', '{not-json');
      expect(readOwner()).toBeNull();

      fakeStorage.setItem('priceSheetOwner', JSON.stringify({ id: '' }));
      expect(readOwner()).toBeNull();

      vi.stubGlobal('localStorage', {
        getItem() {
          throw new Error('denied');
        },
        setItem() {
          throw new Error('quota');
        },
        removeItem() {
          throw new Error('denied');
        },
      });
      expect(readOwner()).toBeNull();
      expect(() => writeOwner({ id: 'u1', grade: 'ADMIN' })).not.toThrow();
    });
  });

  describe('snapshot and edits persistence', () => {
    it('saves and loads snapshots under current key', async () => {
      const store = await openStore('u1');
      expect(await store.loadSnapshot()).toBeNull();

      const snapshot: SheetSnapshot = {
        prices: [],
        rates: [{ id: 1, name: 'Default', rate: 20, isDefault: true }],
        categories: [],
        savedAt: 1700000000000,
      };
      await store.saveSnapshot(snapshot);
      expect(await store.loadSnapshot()).toEqual(snapshot);
      store.close();
    });

    it('saveEdits writes only the diff in one strict readwrite transaction', async () => {
      const store = await openStore('u1');
      const e1 = makeEdit('p1', 'One');
      const e2 = makeEdit('p2', 'Two');
      const e3 = makeEdit('p3', 'Three');

      const first: SheetEdits = { p1: e1, p2: e2 };
      await store.saveEdits({}, first);

      fakeIdb.clearRecordedTxs();

      // e1 keeps the same reference; e2 changes reference; p3 is added.
      const e2Updated = makeEdit('p2', 'Two Updated');
      const second: SheetEdits = { p1: e1, p2: e2Updated, p3: e3 };
      await store.saveEdits(first, second);

      const txs = fakeIdb.getRecordedTxs();
      expect(txs).toHaveLength(1);
      expect(txs[0].options).toEqual({ durability: 'strict' });
      expect(txs[0].ops).toEqual([
        { type: 'put', storeName: 'edits', key: 'p2', value: e2Updated },
        { type: 'put', storeName: 'edits', key: 'p3', value: e3 },
      ]);

      // Delete p1, keep p2 and p3 unchanged.
      fakeIdb.clearRecordedTxs();
      const third: SheetEdits = { p2: e2Updated, p3: e3 };
      await store.saveEdits(second, third);

      const deleteTxs = fakeIdb.getRecordedTxs();
      expect(deleteTxs).toHaveLength(1);
      expect(deleteTxs[0].ops).toEqual([
        { type: 'delete', storeName: 'edits', key: 'p1' },
      ]);

      // Identical maps perform no transaction.
      fakeIdb.clearRecordedTxs();
      await store.saveEdits(third, { p2: e2Updated, p3: e3 });
      expect(fakeIdb.getRecordedTxs()).toHaveLength(0);

      expect(await store.loadEdits()).toEqual(third);
      store.close();
    });

    it('runs saveEdits strictly in order without stale overwrites', async () => {
      const store = await openStore('u1');
      const order: string[] = [];
      let releaseFirst: (() => void) | null = null;

      fakeIdb.setNextTxHook((_txInfo, controls) => {
        order.push('first-started');
        releaseFirst = () => {
          order.push('first-finished');
          controls.complete();
        };
      });

      const e1 = makeEdit('p1', 'First');
      const e2 = makeEdit('p1', 'Second');

      const p1 = store.saveEdits({}, { p1: e1 });
      const p2 = store.saveEdits({ p1: e1 }, { p1: e2 });

      // Give microtasks a chance to run: second write must not have started yet.
      await Promise.resolve();
      await Promise.resolve();
      expect(order).toEqual(['first-started']);
      expect(fakeIdb.getRecordedTxs()).toHaveLength(1);

      releaseFirst?.();
      await Promise.all([p1, p2]);

      expect(order).toEqual(['first-started', 'first-finished']);
      expect(fakeIdb.getRecordedTxs()).toHaveLength(2);
      const loaded = await store.loadEdits();
      expect(loaded.p1.patch.name).toBe('Second');
      store.close();
    });

    it('rejects on transaction abort/error without blocking the next write', async () => {
      const store = await openStore('u1');

      fakeIdb.setNextTxHook((_txInfo, controls) => {
        controls.abort(new Error('disk full'));
      });

      const e1 = makeEdit('p1', 'Will Fail');
      const e2 = makeEdit('p2', 'Should Succeed');

      const failed = store.saveEdits({}, { p1: e1 });
      const succeeded = store.saveEdits({}, { p2: e2 });

      await expect(failed).rejects.toThrow('disk full');
      await expect(succeeded).resolves.toBeUndefined();

      const loaded = await store.loadEdits();
      expect(Object.keys(loaded)).toEqual(['p2']);
      expect(loaded.p2.patch.name).toBe('Should Succeed');
      store.close();
    });

    it('closes the database connection on versionchange', async () => {
      const store = await openStore('u1');
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      expect(fakeIdb.getOpenConnections('price-sheet-u1')).toBe(1);

      await clearSheetData();
      expect(fakeIdb.getOpenConnections('price-sheet-u1')).toBe(0);
      store.close();
    });
  });

  describe('countUnsentEdits', () => {
    it('returns 0 and does not create a missing database', async () => {
      writeOwner({ id: 'u-missing', grade: 'ADMIN' });
      expect(fakeIdb.hasDatabase('price-sheet-u-missing')).toBe(false);

      const count = await countUnsentEdits();
      expect(count).toBe(0);
      expect(fakeIdb.hasDatabase('price-sheet-u-missing')).toBe(false);
    });

    it('returns the number of saved edits for the stored owner', async () => {
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      const store = await openStore('u1');
      await store.saveEdits(
        {},
        {
          p1: makeEdit('p1', 'A'),
          p2: makeEdit('p2', 'B'),
        },
      );
      store.close();

      expect(await countUnsentEdits()).toBe(2);
    });

    it('returns 0 when owner is absent or indexedDB is unavailable', async () => {
      expect(await countUnsentEdits()).toBe(0);

      writeOwner({ id: 'u1', grade: 'ADMIN' });
      vi.stubGlobal('indexedDB', undefined);
      expect(await countUnsentEdits()).toBe(0);
    });
  });

  describe('clearSheetData', () => {
    it('deletes the owner database and removes the owner key', async () => {
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      const store = await openStore('u1');
      await store.saveEdits({}, { p1: makeEdit('p1', 'A') });
      store.close();

      expect(fakeIdb.hasDatabase('price-sheet-u1')).toBe(true);
      await clearSheetData();

      expect(readOwner()).toBeNull();
      expect(fakeIdb.hasDatabase('price-sheet-u1')).toBe(false);
    });

    it('resolves immediately when deleteDatabase is blocked', async () => {
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      fakeIdb.setDeleteMode('blocked');

      await expect(clearSheetData()).resolves.toBeUndefined();
      expect(readOwner()).toBeNull();
    });

    it('resolves after 2 seconds if deleteDatabase hangs', async () => {
      vi.useFakeTimers();
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      fakeIdb.setDeleteMode('hang');

      let resolved = false;
      const promise = clearSheetData().then(() => {
        resolved = true;
      });

      await vi.advanceTimersByTimeAsync(1999);
      expect(resolved).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      await promise;
      expect(resolved).toBe(true);
      expect(readOwner()).toBeNull();
    });

    it('never throws on deleteDatabase errors or missing IDB', async () => {
      writeOwner({ id: 'u1', grade: 'ADMIN' });
      fakeIdb.setDeleteMode('error');
      await expect(clearSheetData()).resolves.toBeUndefined();

      writeOwner({ id: 'u1', grade: 'ADMIN' });
      fakeIdb.setDeleteMode('throw');
      await expect(clearSheetData()).resolves.toBeUndefined();

      writeOwner({ id: 'u1', grade: 'ADMIN' });
      vi.stubGlobal('indexedDB', undefined);
      await expect(clearSheetData()).resolves.toBeUndefined();
      expect(readOwner()).toBeNull();
    });
  });
});
