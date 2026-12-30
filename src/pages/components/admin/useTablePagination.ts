import { useCallback, useEffect, useRef, useState } from 'react';

export const PAGE_SIZE_OPTIONS = [10, 20, 30, 50];
export const DEFAULT_PAGE_SIZE = 20;

// Reads the remembered page size; anything not on the list falls back.
export const readStoredPageSize = (storageKey: string): number => {
  try {
    const stored = Number(window.localStorage.getItem(storageKey));
    return PAGE_SIZE_OPTIONS.includes(stored) ? stored : DEFAULT_PAGE_SIZE;
  } catch {
    return DEFAULT_PAGE_SIZE;
  }
};

export const getPageCount = (totalRows: number, pageSize: number): number =>
  Math.max(1, Math.ceil(totalRows / pageSize));

/**
 * Page and page-size state for an admin table. `storageKey` is where the
 * chosen page size is remembered, one per table.
 *
 * A page or size change is held back while there are unsaved edits: it waits
 * in `hasPendingNavigation` until the admin cancels, discards or saves.
 */
export const useTablePagination = (totalRows: number, storageKey: string) => {
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [page, setPage] = useState(1);
  // A page or size change waiting for the admin to resolve unsaved edits.
  const [pendingNav, setPendingNav] = useState<(() => void) | null>(null);
  // The change a running save will carry out; cancelling clears it.
  const awaitingSave = useRef<(() => void) | null>(null);

  useEffect(() => {
    setPageSize(readStoredPageSize(storageKey));
  }, [storageKey]);

  const totalPages = getPageCount(totalRows, pageSize);
  const currentPage = Math.min(page, totalPages);
  // Keeps the stored page valid when rows disappear (delete, filter).
  useEffect(() => {
    if (page !== currentPage) setPage(currentPage);
  }, [page, currentPage]);

  const resetPage = useCallback(() => setPage(1), []);

  // Runs the change now, or parks it until the unsaved edits are resolved.
  // Leaving the page goes through here too.
  const requestNavigation = (action: () => void, hasUnsavedEdits: boolean) => {
    if (hasUnsavedEdits) setPendingNav(() => action);
    else action();
  };

  const goToPage = (next: number, hasUnsavedEdits: boolean) =>
    requestNavigation(() => setPage(next), hasUnsavedEdits);

  const changePageSize = (next: number, hasUnsavedEdits: boolean) =>
    requestNavigation(() => {
      setPageSize(next);
      setPage(1);
      try {
        window.localStorage.setItem(storageKey, String(next));
      } catch {
        // Storage can be blocked; the choice just is not remembered.
      }
    }, hasUnsavedEdits);

  const cancelNavigation = () => {
    awaitingSave.current = null;
    setPendingNav(null);
  };

  const confirmDiscard = (discard: () => void) => {
    const action = pendingNav;
    setPendingNav(null);
    discard();
    action?.();
  };

  // Moves on only when the save succeeded. The change stays pending until then,
  // which keeps the dialog open so nothing else can be changed meanwhile.
  const confirmSave = async (save: () => Promise<boolean>) => {
    const action = pendingNav;
    awaitingSave.current = action;
    const saved = await save();
    if (awaitingSave.current !== action) return;
    awaitingSave.current = null;
    setPendingNav(null);
    if (saved) action?.();
  };

  return {
    pageSize,
    currentPage,
    totalPages,
    hasPendingNavigation: pendingNav != null,
    resetPage,
    goToPage,
    changePageSize,
    cancelNavigation,
    requestNavigation,
    confirmDiscard,
    confirmSave,
  };
};
