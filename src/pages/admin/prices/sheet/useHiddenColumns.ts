import { useCallback, useEffect, useState } from 'react';

import { COLUMNS, type SheetColumnId } from './gridModel';

export const HIDDEN_COLUMNS_STORAGE_KEY = 'priceSheetHiddenColumns';

const HIDEABLE_COLUMN_IDS: ReadonlySet<string> = new Set(
  COLUMNS.filter((col) => col.id !== 'no' && col.id !== 'name').map(
    (col) => col.id,
  ),
);

export function parseHiddenColumns(
  raw: string | null | undefined,
): ReadonlySet<SheetColumnId> {
  if (raw == null || raw === '') return new Set();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return new Set();
  }
  if (!Array.isArray(parsed)) return new Set();

  const hidden = new Set<SheetColumnId>();
  for (let i = 0; i < parsed.length; i += 1) {
    const item = parsed[i];
    if (typeof item === 'string' && HIDEABLE_COLUMN_IDS.has(item)) {
      hidden.add(item as SheetColumnId);
    }
  }
  return hidden;
}

function readHiddenColumns(): ReadonlySet<SheetColumnId> {
  if (typeof window === 'undefined') return new Set();
  try {
    return parseHiddenColumns(
      window.localStorage.getItem(HIDDEN_COLUMNS_STORAGE_KEY),
    );
  } catch {
    return new Set();
  }
}

function writeHiddenColumns(hidden: ReadonlySet<SheetColumnId>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      HIDDEN_COLUMNS_STORAGE_KEY,
      JSON.stringify(Array.from(hidden)),
    );
  } catch {
    // Ignore storage errors (private mode, quota, disabled storage).
  }
}

export function useHiddenColumns(): {
  hidden: ReadonlySet<SheetColumnId>;
  toggle(id: SheetColumnId): void;
} {
  const [hidden, setHidden] = useState<ReadonlySet<SheetColumnId>>(
    () => new Set(),
  );

  useEffect(() => {
    const stored = readHiddenColumns();
    if (stored.size > 0) {
      setHidden(stored);
    }
  }, []);

  const toggle = useCallback((id: SheetColumnId) => {
    if (!HIDEABLE_COLUMN_IDS.has(id)) return;
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      writeHiddenColumns(next);
      return next;
    });
  }, []);

  return { hidden, toggle };
}
