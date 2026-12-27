import type { ExtendedCategory } from '@/pages/lib/types';

import type { SheetEdit, SheetEdits, SheetPrice, SheetRate } from './types';

export interface SheetSnapshot {
  prices: SheetPrice[];
  rates: SheetRate[];
  categories: ExtendedCategory[];
  savedAt: number;
}

export interface SheetOwner {
  id: string;
  grade: string;
}

export interface SheetStore {
  loadSnapshot(): Promise<SheetSnapshot | null>;
  saveSnapshot(snapshot: SheetSnapshot): Promise<void>;
  loadEdits(): Promise<SheetEdits>;
  saveEdits(prev: SheetEdits, next: SheetEdits): Promise<void>;
  close(): void;
}

const OWNER_KEY = 'priceSheetOwner';
const DB_VERSION = 1;
const SNAPSHOT_STORE = 'snapshot';
const SNAPSHOT_KEY = 'current';
const EDITS_STORE = 'edits';
const CLEAR_TIMEOUT_MS = 2000;

function dbName(userId: string): string {
  return `price-sheet-${userId}`;
}

function getIndexedDB(): IDBFactory | null {
  try {
    if (typeof indexedDB === 'undefined') return null;
    return indexedDB;
  } catch {
    return null;
  }
}

function getLocalStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function readOwner(): SheetOwner | null {
  try {
    const storage = getLocalStorage();
    if (!storage) return null;
    const raw = storage.getItem(OWNER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as SheetOwner).id === 'string' &&
      (parsed as SheetOwner).id.length > 0 &&
      typeof (parsed as SheetOwner).grade === 'string'
    ) {
      return {
        id: (parsed as SheetOwner).id,
        grade: (parsed as SheetOwner).grade,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeOwner(owner: SheetOwner): void {
  try {
    const storage = getLocalStorage();
    if (!storage) return;
    storage.setItem(
      OWNER_KEY,
      JSON.stringify({ id: owner.id, grade: owner.grade }),
    );
  } catch {
    // Storage may be unavailable in private mode or SSR.
  }
}

function runReadWrite(
  db: IDBDatabase,
  storeName: string,
  options: IDBTransactionOptions | undefined,
  work: (store: IDBObjectStore) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      if (err !== undefined) {
        reject(err);
      } else {
        resolve();
      }
    };

    try {
      const tx = options
        ? db.transaction(storeName, 'readwrite', options)
        : db.transaction(storeName, 'readwrite');
      tx.oncomplete = () => finish();
      tx.onerror = () =>
        finish(tx.error ?? new Error('IndexedDB transaction error'));
      tx.onabort = () =>
        finish(tx.error ?? new Error('IndexedDB transaction aborted'));
      const store = tx.objectStore(storeName);
      work(store);
    } catch (err) {
      finish(err);
    }
  });
}

function runReadOnly<T>(
  db: IDBDatabase,
  storeName: string,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (err: unknown, value?: T) => {
      if (settled) return;
      settled = true;
      if (err !== undefined) {
        reject(err);
      } else {
        resolve(value as T);
      }
    };

    try {
      const tx = db.transaction(storeName, 'readonly');
      tx.onerror = () =>
        finish(tx.error ?? new Error('IndexedDB transaction error'));
      tx.onabort = () =>
        finish(tx.error ?? new Error('IndexedDB transaction aborted'));
      const req = work(tx.objectStore(storeName));
      req.onsuccess = () => finish(undefined, req.result);
      req.onerror = () =>
        finish(req.error ?? new Error('IndexedDB request error'));
    } catch (err) {
      finish(err);
    }
  });
}

export function openStore(userId: string): Promise<SheetStore> {
  const idb = getIndexedDB();
  if (!idb) {
    return Promise.reject(new Error('IndexedDB is not available'));
  }

  return new Promise<SheetStore>((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = idb.open(dbName(userId), DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        db.createObjectStore(SNAPSHOT_STORE);
      }
      if (!db.objectStoreNames.contains(EDITS_STORE)) {
        db.createObjectStore(EDITS_STORE, { keyPath: 'id' });
      }
    };

    req.onerror = () => {
      reject(req.error ?? new Error('Failed to open IndexedDB'));
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
      };

      let writeQueue: Promise<void> = Promise.resolve();
      const enqueueWrite = (task: () => Promise<void>): Promise<void> => {
        const next = writeQueue.then(task, task);
        writeQueue = next.catch(() => undefined);
        return next;
      };

      const store: SheetStore = {
        async loadSnapshot(): Promise<SheetSnapshot | null> {
          const result = await runReadOnly<SheetSnapshot | undefined>(
            db,
            SNAPSHOT_STORE,
            (objectStore) => objectStore.get(SNAPSHOT_KEY),
          );
          return result ?? null;
        },

        saveSnapshot(snapshot: SheetSnapshot): Promise<void> {
          return enqueueWrite(() =>
            runReadWrite(db, SNAPSHOT_STORE, undefined, (objectStore) => {
              objectStore.put(snapshot, SNAPSHOT_KEY);
            }),
          );
        },

        async loadEdits(): Promise<SheetEdits> {
          const records = await runReadOnly<SheetEdit[]>(
            db,
            EDITS_STORE,
            (objectStore) => objectStore.getAll(),
          );
          const edits: SheetEdits = {};
          if (Array.isArray(records)) {
            records.forEach((record) => {
              if (record && typeof record.id === 'string') {
                edits[record.id] = record;
              }
            });
          }
          return edits;
        },

        saveEdits(prev: SheetEdits, next: SheetEdits): Promise<void> {
          return enqueueWrite(() => {
            const toPut: SheetEdit[] = [];
            const toDelete: string[] = [];

            Object.keys(next).forEach((id) => {
              if (prev[id] !== next[id]) {
                toPut.push(next[id]);
              }
            });

            Object.keys(prev).forEach((id) => {
              if (!Object.prototype.hasOwnProperty.call(next, id)) {
                toDelete.push(id);
              }
            });

            if (toPut.length === 0 && toDelete.length === 0) {
              return Promise.resolve();
            }

            return runReadWrite(
              db,
              EDITS_STORE,
              { durability: 'strict' },
              (objectStore) => {
                toPut.forEach((edit) => {
                  objectStore.put(edit);
                });
                toDelete.forEach((id) => {
                  objectStore.delete(id);
                });
              },
            );
          });
        },

        close(): void {
          db.close();
        },
      };

      resolve(store);
    };
  });
}

export function countUnsentEdits(): Promise<number> {
  const owner = readOwner();
  if (!owner) return Promise.resolve(0);

  const idb = getIndexedDB();
  if (!idb) return Promise.resolve(0);

  return new Promise<number>((resolve) => {
    let settled = false;
    const finish = (count: number) => {
      if (settled) return;
      settled = true;
      resolve(count);
    };

    try {
      const req = idb.open(dbName(owner.id), DB_VERSION);

      req.onupgradeneeded = (event) => {
        // Avoid creating an empty database when none exists yet.
        if (event.oldVersion === 0) {
          req.transaction?.abort();
        }
      };

      req.onerror = () => finish(0);
      req.onblocked = () => finish(0);

      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
        };

        if (!db.objectStoreNames.contains(EDITS_STORE)) {
          db.close();
          finish(0);
          return;
        }

        try {
          const tx = db.transaction(EDITS_STORE, 'readonly');
          const countReq = tx.objectStore(EDITS_STORE).count();
          countReq.onsuccess = () => {
            const count =
              typeof countReq.result === 'number' ? countReq.result : 0;
            db.close();
            finish(count);
          };
          countReq.onerror = () => {
            db.close();
            finish(0);
          };
          tx.onerror = () => {
            db.close();
            finish(0);
          };
          tx.onabort = () => {
            db.close();
            finish(0);
          };
        } catch {
          db.close();
          finish(0);
        }
      };
    } catch {
      finish(0);
    }
  });
}

export function clearSheetData(): Promise<void> {
  const owner = readOwner();

  try {
    getLocalStorage()?.removeItem(OWNER_KEY);
  } catch {
    // Ignore storage errors.
  }

  if (!owner) return Promise.resolve();

  const idb = getIndexedDB();
  if (!idb) return Promise.resolve();

  return new Promise<void>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const done = () => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      resolve();
    };

    timer = setTimeout(done, CLEAR_TIMEOUT_MS);

    try {
      const req = idb.deleteDatabase(dbName(owner.id));
      req.onsuccess = done;
      req.onerror = done;
      req.onblocked = done;
    } catch {
      done();
    }
  });
}
