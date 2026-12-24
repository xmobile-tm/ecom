// @vitest-environment jsdom

import {
  DEFAULT_PAGE_SIZE,
  getPageCount,
  readStoredPageSize,
  useTablePagination,
} from '@/pages/components/admin/useTablePagination';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PAGE_SIZE_STORAGE_KEY = 'testTablePageSize';

beforeEach(() => {
  window.localStorage.clear();
});

describe('getPageCount', () => {
  it('rounds up and never goes below one page', () => {
    expect(getPageCount(0, 20)).toBe(1);
    expect(getPageCount(20, 20)).toBe(1);
    expect(getPageCount(21, 20)).toBe(2);
    expect(getPageCount(101, 10)).toBe(11);
  });
});

describe('readStoredPageSize', () => {
  it('defaults to 20 when nothing is stored', () => {
    expect(readStoredPageSize(PAGE_SIZE_STORAGE_KEY)).toBe(DEFAULT_PAGE_SIZE);
    expect(DEFAULT_PAGE_SIZE).toBe(20);
  });

  it.each([10, 20, 30, 50])('accepts the stored size %i', (size) => {
    window.localStorage.setItem(PAGE_SIZE_STORAGE_KEY, String(size));
    expect(readStoredPageSize(PAGE_SIZE_STORAGE_KEY)).toBe(size);
  });

  it.each(['15', '0', '-10', 'abc', '', '1e2', '20.5'])(
    'ignores the bad stored value %j',
    (value) => {
      window.localStorage.setItem(PAGE_SIZE_STORAGE_KEY, value);
      expect(readStoredPageSize(PAGE_SIZE_STORAGE_KEY)).toBe(DEFAULT_PAGE_SIZE);
    },
  );

  it('falls back when storage is blocked', () => {
    const spy = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('blocked');
      });
    expect(readStoredPageSize(PAGE_SIZE_STORAGE_KEY)).toBe(DEFAULT_PAGE_SIZE);
    spy.mockRestore();
  });
});

describe('useTablePagination: paging', () => {
  it('starts on page 1 with the default size', () => {
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    expect(result.current.currentPage).toBe(1);
    expect(result.current.pageSize).toBe(20);
    expect(result.current.totalPages).toBe(5);
  });

  it('uses the remembered page size after mount', () => {
    window.localStorage.setItem(PAGE_SIZE_STORAGE_KEY, '50');
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    expect(result.current.pageSize).toBe(50);
    expect(result.current.totalPages).toBe(2);
  });

  it('moves to another page right away when nothing is unsaved', () => {
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    act(() => result.current.goToPage(3, false));
    expect(result.current.currentPage).toBe(3);
    expect(result.current.hasPendingNavigation).toBe(false);
  });

  it('resetPage goes back to page 1', () => {
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    act(() => result.current.goToPage(4, false));
    act(() => result.current.resetPage());
    expect(result.current.currentPage).toBe(1);
  });

  it('pulls the page back when the rows shrink (delete or filter)', () => {
    const { result, rerender } = renderHook(
      ({ rows }) => useTablePagination(rows, PAGE_SIZE_STORAGE_KEY),
      { initialProps: { rows: 95 } },
    );
    act(() => result.current.goToPage(5, false));
    expect(result.current.currentPage).toBe(5);
    rerender({ rows: 30 });
    expect(result.current.currentPage).toBe(2);
    rerender({ rows: 0 });
    expect(result.current.currentPage).toBe(1);
    expect(result.current.totalPages).toBe(1);
  });

  it('changing the page size goes to page 1 and remembers the size', () => {
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    act(() => result.current.goToPage(4, false));
    act(() => result.current.changePageSize(10, false));
    expect(result.current.pageSize).toBe(10);
    expect(result.current.currentPage).toBe(1);
    expect(result.current.totalPages).toBe(10);
    expect(window.localStorage.getItem(PAGE_SIZE_STORAGE_KEY)).toBe('10');
  });

  it('still changes the size when storage is blocked', () => {
    const spy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('blocked');
      });
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    act(() => result.current.changePageSize(30, false));
    expect(result.current.pageSize).toBe(30);
    spy.mockRestore();
  });
});

describe('useTablePagination: unsaved edits warning', () => {
  it('does NOT change the page while edits are unsaved; it asks first', () => {
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    act(() => result.current.goToPage(3, true));
    expect(result.current.currentPage).toBe(1);
    expect(result.current.hasPendingNavigation).toBe(true);
  });

  it('does NOT change the page size while edits are unsaved; it asks first', () => {
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    act(() => result.current.changePageSize(50, true));
    expect(result.current.pageSize).toBe(20);
    expect(result.current.currentPage).toBe(1);
    expect(result.current.hasPendingNavigation).toBe(true);
    expect(window.localStorage.getItem(PAGE_SIZE_STORAGE_KEY)).toBeNull();
  });

  it('Cancel keeps the page, the size and the edits', () => {
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    act(() => result.current.goToPage(2, false));
    act(() => result.current.goToPage(4, true));
    act(() => result.current.cancelNavigation());
    expect(result.current.currentPage).toBe(2);
    expect(result.current.hasPendingNavigation).toBe(false);
  });

  it('Discard drops the edits first, then moves to the wanted page', () => {
    const order: string[] = [];
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    act(() => result.current.goToPage(3, true));
    act(() =>
      result.current.confirmDiscard(() => {
        order.push(`discard at page ${result.current.currentPage}`);
      }),
    );
    expect(order).toEqual(['discard at page 1']);
    expect(result.current.currentPage).toBe(3);
    expect(result.current.hasPendingNavigation).toBe(false);
  });

  it('Discard also applies a waiting page-size change', () => {
    const discard = vi.fn();
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    act(() => result.current.changePageSize(10, true));
    act(() => result.current.confirmDiscard(discard));
    expect(discard).toHaveBeenCalledTimes(1);
    expect(result.current.pageSize).toBe(10);
    expect(window.localStorage.getItem(PAGE_SIZE_STORAGE_KEY)).toBe('10');
  });

  it('Save moves on after the save succeeds', async () => {
    const save = vi.fn().mockResolvedValue(true);
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    act(() => result.current.goToPage(3, true));
    await act(async () => {
      await result.current.confirmSave(save);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.currentPage).toBe(3);
    expect(result.current.hasPendingNavigation).toBe(false);
  });

  it('Save does NOT move on when the save fails', async () => {
    const save = vi.fn().mockResolvedValue(false);
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    act(() => result.current.goToPage(3, true));
    await act(async () => {
      await result.current.confirmSave(save);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.currentPage).toBe(1);
    expect(result.current.hasPendingNavigation).toBe(false);
  });

  it('Save does NOT apply a page-size change when the save fails', async () => {
    const save = vi.fn().mockResolvedValue(false);
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    act(() => result.current.changePageSize(50, true));
    await act(async () => {
      await result.current.confirmSave(save);
    });
    expect(result.current.pageSize).toBe(20);
    expect(window.localStorage.getItem(PAGE_SIZE_STORAGE_KEY)).toBeNull();
  });

  it('a second blocked change replaces the first one that was waiting', () => {
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    act(() => result.current.goToPage(2, true));
    act(() => result.current.goToPage(4, true));
    act(() => result.current.confirmDiscard(() => {}));
    expect(result.current.currentPage).toBe(4);
  });

  it('confirm buttons with nothing waiting do nothing', async () => {
    const discard = vi.fn();
    const save = vi.fn().mockResolvedValue(true);
    const { result } = renderHook(() =>
      useTablePagination(95, PAGE_SIZE_STORAGE_KEY),
    );
    act(() => result.current.confirmDiscard(discard));
    await act(async () => {
      await result.current.confirmSave(save);
    });
    expect(result.current.currentPage).toBe(1);
    expect(result.current.hasPendingNavigation).toBe(false);
  });
});
