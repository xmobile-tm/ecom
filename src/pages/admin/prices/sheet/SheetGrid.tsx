/* eslint-disable no-continue */
import '@glideapps/glide-data-grid/dist/index.css';

import DataEditor, {
  CompactSelection,
  GridCellKind,
  type DataEditorRef,
  type EditListItem,
  type FillPatternEventArgs,
  type GridCell,
  type GridColumn,
  type GridSelection,
  type Highlight,
  type Item,
  type Rectangle,
  type Theme,
} from '@glideapps/glide-data-grid';
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { parseBulkOp } from './amounts';
import { applyPatch } from './edits';
import {
  bulkChanges,
  cellCopyText,
  cellText,
  clearSaleChanges,
  fillChanges,
  pasteChanges,
  selectedIdsInColumn,
  summarizeSelection,
  toChange,
  type GridRect,
  type SelectionSummary,
  type SheetColumnDef,
  type SheetColumnId,
} from './gridModel';
import type { SheetRow } from './rows';
import type {
  CellChange,
  SheetEdit,
  SheetEdits,
  SheetPrice,
  SheetRate,
} from './types';

export interface PickAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SheetGridHandle {
  focus(): void;
  reveal(row: number, col: number): void;
}

export interface SheetGridProps {
  columns: readonly SheetColumnDef[];
  rows: SheetRow[];
  pricesById: Map<string, SheetPrice>;
  edits: SheetEdits;
  rates: SheetRate[];
  categoryNames: Map<string, string>;
  labels: Record<SheetColumnId, string>;
  highlight: { row: number; col: number }[];
  onChange: (changes: CellChange[]) => void;
  onInvalid: (raw: string) => void;
  onPick: (
    field: 'rate' | 'category',
    ids: string[],
    anchor: PickAnchor,
  ) => void;
  onSelectionChange?: (info: SelectionSummary) => void;
}

interface ActiveEdit {
  col: number;
  row: number;
  id: string;
  columnId: SheetColumnId;
  initialRaw: string;
  mode: 'type' | 'edit';
  committing: boolean;
}

const ROW_HEIGHT = 36;
const HEADER_HEIGHT = 40;
const FREEZE_COLUMNS = 2;

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const EMPTY_SELECTION: GridSelection = {
  columns: CompactSelection.empty(),
  rows: CompactSelection.empty(),
  current: undefined,
};

const GRID_THEME: Partial<Theme> = {
  accentColor: '#217346',
  accentFg: '#FFFFFF',
  accentLight: 'rgba(33, 115, 70, 0.14)',
  bgHeader: '#B9CDE5',
  bgHeaderHasFocus: '#95B3D7',
  bgHeaderHovered: '#A9C2DF',
  textHeader: '#1A1A1A',
  textHeaderSelected: '#111111',
  headerFontStyle: '600 16px',
  headerBottomBorderColor: '#8FA7C4',
  borderColor: '#D4D4D4',
  horizontalBorderColor: '#D4D4D4',
  bgCell: '#FFFFFF',
  bgCellMedium: '#F8FAFC',
  textDark: '#1A1A1A',
  textMedium: '#4B5563',
  textLight: '#6B7280',
  baseFontStyle: '600 16px',
  fontFamily:
    'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  cellHorizontalPadding: 6,
  cellVerticalPadding: 2,
};

const SECTION_THEME: Partial<Theme> = {
  bgCell: '#FFFF00',
  textDark: '#FF0000',
  baseFontStyle: '600 16px',
};

const EDITED_THEME: Partial<Theme> = {
  bgCell: '#FFF2B3',
};

const NOTICE_THEME: Partial<Theme> = {
  bgCell: '#FFD6D6',
};

const SOLD_OUT_NAME_THEME: Partial<Theme> = {
  textDark: '#888888',
};

const SOLD_OUT_EDITED_NAME_THEME: Partial<Theme> = {
  bgCell: '#FFF2B3',
  textDark: '#888888',
};

const SOLD_OUT_NOTICE_NAME_THEME: Partial<Theme> = {
  bgCell: '#FFD6D6',
  textDark: '#888888',
};

const READONLY_THEME: Partial<Theme> = {
  bgCell: '#F8FAFC',
  textDark: '#4B5563',
};

const EMPTY_CELL: GridCell = {
  kind: GridCellKind.Text,
  data: '',
  displayData: '',
  allowOverlay: false,
  readonly: true,
};

const KEYBINDINGS = {
  search: false,
  activateCell: false,
  downFill: false,
  rightFill: false,
  delete: 'Backspace|Delete',
} as const;

function isCellEdited(
  edit: SheetEdit | undefined,
  colId: SheetColumnId,
): boolean {
  if (edit == null) return false;
  const { patch } = edit;
  switch (colId) {
    case 'name':
      return patch.name !== undefined;
    case 'tmt':
      return patch.priceInTmt !== undefined;
    case 'usd':
      return patch.price !== undefined;
    case 'rate':
      return 'dollarRateId' in patch && patch.dollarRateId !== undefined;
    case 'display':
      return 'displayPriceTmt' in patch && patch.displayPriceTmt !== undefined;
    case 'sale':
      return 'salePriceTmt' in patch && patch.salePriceTmt !== undefined;
    case 'category':
      return 'categoryId' in patch && patch.categoryId !== undefined;
    case 'outOfStock':
      return patch.isOutOfStock !== undefined;
    default:
      return false;
  }
}

function cellThemeOverride(
  colId: SheetColumnId,
  edited: boolean,
  hasNotice: boolean,
  soldOut: boolean,
  readOnly: boolean,
): Partial<Theme> | undefined {
  if (readOnly) return READONLY_THEME;
  if (colId === 'name' && soldOut) {
    if (edited) {
      return hasNotice
        ? SOLD_OUT_NOTICE_NAME_THEME
        : SOLD_OUT_EDITED_NAME_THEME;
    }
    return SOLD_OUT_NAME_THEME;
  }
  if (edited) {
    return hasNotice ? NOTICE_THEME : EDITED_THEME;
  }
  return undefined;
}

function selectionToRanges(
  selection: GridSelection,
  rowCount: number,
): GridRect[] {
  const ranges: GridRect[] = [];
  if (selection.current != null) {
    ranges.push(selection.current.range);
    for (let i = 0; i < selection.current.rangeStack.length; i += 1) {
      ranges.push(selection.current.rangeStack[i]);
    }
  }
  if (selection.columns.length > 0 && rowCount > 0) {
    const cols = selection.columns.toArray();
    for (let i = 0; i < cols.length; i += 1) {
      ranges.push({ x: cols[i], y: 0, width: 1, height: rowCount });
    }
  }
  return ranges;
}

function sameSelectionSummary(
  a: SelectionSummary | null,
  b: SelectionSummary,
): boolean {
  if (a === null) return false;
  if (a.count !== b.count || a.sum !== b.sum) return false;
  if (a.ids.length !== b.ids.length) return false;
  for (let i = 0; i < a.ids.length; i += 1) {
    if (a.ids[i] !== b.ids[i]) return false;
  }
  return true;
}

function startsWithRelativeBulkOp(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 2) return false;
  const ch = trimmed[0];
  return ch === '+' || ch === '-' || ch === '*' || ch === '/';
}

const SheetGrid = forwardRef<SheetGridHandle, SheetGridProps>(
  function SheetGrid(
    {
      columns,
      rows,
      pricesById,
      edits,
      rates,
      categoryNames,
      labels,
      highlight,
      onChange,
      onInvalid,
      onPick,
      onSelectionChange,
    },
    ref,
  ) {
    const wrapperRef = useRef<HTMLDivElement | null>(null);
    const dataEditorRef = useRef<DataEditorRef | null>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);

    const columnsKey = useMemo(
      () => columns.map((c) => c.id).join(','),
      [columns],
    );
    // A selection is positions, so it only holds while the same rows and
    // columns sit at them.
    const rowsKey = useMemo(
      () => rows.map((r) => (r.kind === 'price' ? r.id : r.key)).join(','),
      [rows],
    );
    const selectionKey = `${columnsKey}|${rowsKey}`;

    const [columnWidths, setColumnWidths] = useState<
      Partial<Record<SheetColumnId, number>>
    >({});
    const [selectionState, setSelectionState] = useState<{
      key: string;
      selection: GridSelection;
    }>(() => ({ key: selectionKey, selection: EMPTY_SELECTION }));

    const selection =
      selectionState.key === selectionKey
        ? selectionState.selection
        : EMPTY_SELECTION;

    const selectionRef = useRef<GridSelection>(EMPTY_SELECTION);
    const columnsRef = useRef(columns);
    const prevColumnsKeyRef = useRef(columnsKey);
    const latestColumnsKeyRef = useRef(columnsKey);
    latestColumnsKeyRef.current = columnsKey;
    const prevRowsKeyRef = useRef(rowsKey);
    const latestSelectionKeyRef = useRef(selectionKey);
    latestSelectionKeyRef.current = selectionKey;

    const rowsRef = useRef(rows);
    rowsRef.current = rows;

    const pricesByIdRef = useRef(pricesById);
    pricesByIdRef.current = pricesById;

    const editsRef = useRef(edits);
    editsRef.current = edits;

    const ratesRef = useRef(rates);
    ratesRef.current = rates;

    const categoryNamesRef = useRef(categoryNames);
    categoryNamesRef.current = categoryNames;

    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    const onInvalidRef = useRef(onInvalid);
    onInvalidRef.current = onInvalid;

    const onPickRef = useRef(onPick);
    onPickRef.current = onPick;

    const activeEditRef = useRef<ActiveEdit | null>(null);
    const ignoreCanvasFocusRef = useRef(false);
    const lastSummaryRef = useRef<SelectionSummary | null>(null);

    // Cache patched rows per SheetEdit reference so redraws stay O(1).
    const patchedByEditRef = useRef<
      WeakMap<SheetEdit, { price: SheetPrice; patched: SheetPrice }>
    >(new WeakMap());

    const getPatchedPrice = useCallback(
      (price: SheetPrice, edit: SheetEdit | undefined): SheetPrice => {
        if (edit === undefined) return price;
        const cached = patchedByEditRef.current.get(edit);
        if (cached !== undefined && cached.price === price) {
          return cached.patched;
        }
        const patched = applyPatch(price, edit);
        patchedByEditRef.current.set(edit, { price, patched });
        return patched;
      },
      [],
    );

    const hideInput = useCallback(() => {
      const input = inputRef.current;
      if (input == null) return;
      input.style.opacity = '0';
      input.style.pointerEvents = 'none';
      input.style.left = '-9999px';
      input.style.top = '-9999px';
    }, []);

    const positionInput = useCallback((bounds: Rectangle, align: string) => {
      const input = inputRef.current;
      const wrapper = wrapperRef.current;
      if (input == null || wrapper == null) return false;

      const wrapRect = wrapper.getBoundingClientRect();
      const left = bounds.x - wrapRect.left;
      const top = bounds.y - wrapRect.top;

      input.style.left = `${left}px`;
      input.style.top = `${top}px`;
      input.style.width = `${Math.max(bounds.width, 40)}px`;
      input.style.height = `${bounds.height}px`;
      input.style.textAlign = align;
      input.style.opacity = '1';
      input.style.pointerEvents = 'auto';
      return true;
    }, []);

    const setSelectionSync = useCallback((next: GridSelection) => {
      selectionRef.current = next;
      setSelectionState({
        key: latestSelectionKeyRef.current,
        selection: next,
      });
    }, []);

    const selectCell = useCallback(
      (col: number, row: number, vAlign?: 'start' | 'center' | 'end') => {
        const currentRows = rowsRef.current;
        const currentCols = columnsRef.current;
        if (currentRows.length === 0 || currentCols.length === 0) return;
        const clampedCol = Math.max(0, Math.min(currentCols.length - 1, col));
        const clampedRow = Math.max(0, Math.min(currentRows.length - 1, row));
        setSelectionSync({
          columns: CompactSelection.empty(),
          rows: CompactSelection.empty(),
          current: {
            cell: [clampedCol, clampedRow],
            range: { x: clampedCol, y: clampedRow, width: 1, height: 1 },
            rangeStack: [],
          },
        });
        dataEditorRef.current?.scrollTo(
          clampedCol,
          clampedRow,
          'both',
          0,
          0,
          vAlign ? { vAlign } : undefined,
        );
      },
      [setSelectionSync],
    );

    const moveSelectionFrom = useCallback(
      (col: number, row: number, dx: number, dy: number) => {
        const currentRows = rowsRef.current;
        const currentCols = columnsRef.current;
        if (currentRows.length === 0 || currentCols.length === 0) return;

        let nextCol = col;
        let nextRow = row;

        if (dx !== 0) {
          nextCol = Math.max(0, Math.min(currentCols.length - 1, col + dx));
        }

        if (dy !== 0) {
          let candidate = row + dy;
          while (
            candidate >= 0 &&
            candidate < currentRows.length &&
            currentRows[candidate].kind === 'section'
          ) {
            candidate += dy;
          }
          if (candidate >= 0 && candidate < currentRows.length) {
            nextRow = candidate;
          }
        }

        selectCell(nextCol, nextRow);
      },
      [selectCell],
    );

    const commitEdit = useCallback(
      (options?: {
        move?: readonly [number, number];
        fillSelection?: boolean;
        refocusGrid?: boolean;
      }) => {
        const edit = activeEditRef.current;
        if (edit == null || edit.committing) return;
        edit.committing = true;

        const input = inputRef.current;
        const raw = input != null ? input.value : '';

        activeEditRef.current = null;
        ignoreCanvasFocusRef.current = false;
        hideInput();

        const currentRows = rowsRef.current;
        const currentCols = columnsRef.current;
        const currentPrices = pricesByIdRef.current;
        const currentEdits = editsRef.current;
        const currentRates = ratesRef.current;
        const currentCats = categoryNamesRef.current;
        const colDef = currentCols[edit.col];

        const ranges = selectionToRanges(
          selectionRef.current,
          currentRows.length,
        );
        const effectiveRanges =
          ranges.length > 0
            ? ranges
            : [{ x: edit.col, y: edit.row, width: 1, height: 1 }];

        const isMultiSelection =
          effectiveRanges.length > 1 ||
          effectiveRanges[0].width > 1 ||
          effectiveRanges[0].height > 1;

        if (options?.fillSelection && isMultiSelection) {
          const bulkOp =
            colDef?.money && startsWithRelativeBulkOp(raw)
              ? parseBulkOp(raw)
              : null;

          if (bulkOp !== null) {
            const changes = bulkChanges(
              currentRows,
              effectiveRanges,
              bulkOp,
              currentPrices,
              currentEdits,
              currentCols,
            );
            if (changes.length > 0) {
              onChangeRef.current(changes);
            } else {
              onInvalidRef.current(raw);
            }
          } else {
            const seen = new Set<string>();
            const changes: CellChange[] = [];
            let firstInvalid: string | null = null;

            for (let i = 0; i < effectiveRanges.length; i += 1) {
              const r = effectiveRanges[i];
              const startY = Math.max(0, r.y);
              const endY = Math.min(currentRows.length, r.y + r.height);
              const startX = Math.max(0, r.x);
              const endX = Math.min(currentCols.length, r.x + r.width);

              for (let rowIdx = startY; rowIdx < endY; rowIdx += 1) {
                const targetRow = currentRows[rowIdx];
                if (targetRow.kind !== 'price') continue;
                for (let colIdx = startX; colIdx < endX; colIdx += 1) {
                  const targetCol = currentCols[colIdx];
                  if (targetCol.readOnly) continue;
                  const key = `${rowIdx}:${colIdx}`;
                  if (seen.has(key)) continue;
                  seen.add(key);

                  const res = toChange(
                    targetRow.id,
                    targetCol.id,
                    raw,
                    currentRates,
                    currentCats,
                  );
                  if (res === 'invalid') {
                    if (firstInvalid === null) firstInvalid = raw;
                  } else if (res !== null) {
                    changes.push(res);
                  }
                }
              }
            }

            if (changes.length > 0) {
              onChangeRef.current(changes);
            }
            if (firstInvalid !== null) {
              onInvalidRef.current(firstInvalid);
            }
          }
        } else if (raw !== edit.initialRaw) {
          const bulkOp =
            colDef?.money && startsWithRelativeBulkOp(raw)
              ? parseBulkOp(raw)
              : null;

          if (bulkOp !== null) {
            const changes = bulkChanges(
              currentRows,
              effectiveRanges,
              bulkOp,
              currentPrices,
              currentEdits,
              currentCols,
            );
            if (changes.length > 0) {
              onChangeRef.current(changes);
            } else {
              onInvalidRef.current(raw);
            }
          } else {
            const res = toChange(
              edit.id,
              edit.columnId,
              raw,
              currentRates,
              currentCats,
            );
            if (res === 'invalid') {
              onInvalidRef.current(raw);
            } else if (res !== null) {
              onChangeRef.current([res]);
            }
          }
        }

        if (options?.move != null) {
          moveSelectionFrom(
            edit.col,
            edit.row,
            options.move[0],
            options.move[1],
          );
        }

        if (options?.refocusGrid !== false) {
          dataEditorRef.current?.focus();
        }
      },
      [hideInput, moveSelectionFrom],
    );

    const cancelEdit = useCallback(() => {
      if (activeEditRef.current == null) return;
      activeEditRef.current = null;
      ignoreCanvasFocusRef.current = false;
      hideInput();
      dataEditorRef.current?.focus();
    }, [hideInput]);

    const openEditor = useCallback(
      (
        col: number,
        row: number,
        mode: 'type' | 'edit',
        guardCanvasRaf = false,
      ): boolean => {
        const currentRows = rowsRef.current;
        if (row < 0 || row >= currentRows.length) return false;
        const targetRow = currentRows[row];
        if (targetRow.kind !== 'price') return false;

        const colDef = columnsRef.current[col];
        if (
          colDef == null ||
          colDef.readOnly ||
          colDef.id === 'outOfStock' ||
          colDef.id === 'rate' ||
          colDef.id === 'category'
        ) {
          return false;
        }

        const base = pricesByIdRef.current.get(targetRow.id);
        if (base == null) return false;
        const patched = getPatchedPrice(base, editsRef.current[targetRow.id]);

        let bounds = dataEditorRef.current?.getBounds(col, row);
        if (bounds == null) {
          dataEditorRef.current?.scrollTo(col, row);
          bounds = dataEditorRef.current?.getBounds(col, row);
        }
        if (bounds == null) return false;

        const input = inputRef.current;
        if (input == null) return false;

        const initialRaw = cellCopyText(
          patched,
          colDef.id,
          targetRow.no,
          ratesRef.current,
          categoryNamesRef.current,
        );

        activeEditRef.current = {
          col,
          row,
          id: targetRow.id,
          columnId: colDef.id,
          initialRaw,
          mode,
          committing: false,
        };

        input.value = mode === 'edit' ? initialRaw : '';
        if (!positionInput(bounds, colDef.align)) {
          activeEditRef.current = null;
          return false;
        }

        if (guardCanvasRaf) {
          ignoreCanvasFocusRef.current = true;
          window.requestAnimationFrame(() => {
            ignoreCanvasFocusRef.current = false;
            if (
              activeEditRef.current != null &&
              document.activeElement !== inputRef.current
            ) {
              inputRef.current?.focus({ preventScroll: true });
            }
          });
        }

        input.focus({ preventScroll: true });
        if (mode === 'edit') {
          const len = initialRaw.length;
          input.setSelectionRange(len, len);
        }
        return true;
      },
      [getPatchedPrice, positionInput],
    );

    const openPicker = useCallback((col: number, row: number) => {
      const currentCols = columnsRef.current;
      const colDef = currentCols[col];
      if (
        colDef == null ||
        (colDef.id !== 'rate' && colDef.id !== 'category')
      ) {
        return;
      }
      const currentRows = rowsRef.current;
      const ranges = selectionToRanges(
        selectionRef.current,
        currentRows.length,
      );
      const ids = selectedIdsInColumn(
        currentRows,
        ranges,
        col,
        row,
        currentCols,
      );
      if (ids.length === 0) return;

      const bounds = dataEditorRef.current?.getBounds(col, row) ?? {
        x: 0,
        y: 0,
        width: colDef.defaultWidth,
        height: ROW_HEIGHT,
      };
      onPickRef.current(colDef.id, ids, {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
      });
    }, []);

    // Commit any active edit against the previous column set, then reset
    // selection and stored column indices whenever the column set changes.
    useIsomorphicLayoutEffect(() => {
      if (prevColumnsKeyRef.current === columnsKey) {
        columnsRef.current = columns;
        return;
      }
      if (activeEditRef.current != null) {
        commitEdit({ refocusGrid: false });
      }
      prevColumnsKeyRef.current = columnsKey;
      columnsRef.current = columns;
      ignoreCanvasFocusRef.current = false;
      lastSummaryRef.current = null;
      setSelectionSync(EMPTY_SELECTION);
    }, [columns, columnsKey, commitEdit, setSelectionSync]);

    useIsomorphicLayoutEffect(() => {
      if (prevRowsKeyRef.current === rowsKey) return;
      prevRowsKeyRef.current = rowsKey;
      lastSummaryRef.current = null;
      setSelectionSync(EMPTY_SELECTION);
    }, [rowsKey, setSelectionSync]);

    // An open editor follows its price to the row's new place. It is cancelled
    // only when the price is no longer shown.
    useEffect(() => {
      const edit = activeEditRef.current;
      if (edit == null) return;
      const row = rows[edit.row];
      if (row?.kind === 'price' && row.id === edit.id) return;

      const next = rows.findIndex(
        (r) => r.kind === 'price' && r.id === edit.id,
      );
      if (next < 0) {
        activeEditRef.current = null;
        ignoreCanvasFocusRef.current = false;
        hideInput();
        return;
      }
      edit.row = next;
      selectCell(edit.col, next);
      const bounds = dataEditorRef.current?.getBounds(edit.col, next);
      const colDef = columnsRef.current[edit.col];
      if (bounds != null && colDef != null) {
        positionInput(bounds, colDef.align);
      }
    }, [rows, hideInput, selectCell, positionInput]);

    // Report selection summary when selection or visible data changes.
    useEffect(() => {
      if (onSelectionChange == null) return;
      const ranges = selectionToRanges(selection, rows.length);
      const summary = summarizeSelection(
        rows,
        ranges,
        pricesById,
        edits,
        columns,
      );
      if (!sameSelectionSummary(lastSummaryRef.current, summary)) {
        lastSummaryRef.current = summary;
        onSelectionChange(summary);
      }
    }, [selection, rows, pricesById, edits, columns, onSelectionChange]);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          dataEditorRef.current?.focus();
        },
        reveal: (row: number, col: number) => {
          if (activeEditRef.current != null) {
            commitEdit({ refocusGrid: false });
          }
          selectCell(col, row, 'center');
        },
      }),
      [commitEdit, selectCell],
    );

    const gridColumns = useMemo<GridColumn[]>(
      () =>
        columns.map((col) => ({
          id: col.id,
          title: labels[col.id] ?? col.id,
          width: columnWidths[col.id] ?? col.defaultWidth,
        })),
      [columns, labels, columnWidths],
    );

    const highlightRegions = useMemo<Highlight[] | undefined>(() => {
      if (highlight.length === 0) return undefined;
      const valid = highlight.filter(
        (h) => h.col >= 0 && h.col < columns.length,
      );
      if (valid.length === 0) return undefined;
      return valid.map((h) => ({
        color: 'rgba(255, 193, 7, 0.38)',
        range: { x: h.col, y: h.row, width: 1, height: 1 },
        style: 'solid',
      }));
    }, [highlight, columns.length]);

    const getCellContent = useCallback(
      ([col, row]: Item): GridCell => {
        const sheetRow = rows[row];
        const colDef = columns[col];
        if (sheetRow == null || colDef == null) return EMPTY_CELL;

        if (sheetRow.kind === 'section') {
          const text = colDef.id === 'name' ? sheetRow.title : '';
          return {
            kind: GridCellKind.Text,
            data: text,
            displayData: text,
            copyData: text,
            allowOverlay: false,
            readonly: true,
            themeOverride: SECTION_THEME,
          };
        }

        const base = pricesById.get(sheetRow.id);
        if (base == null) return EMPTY_CELL;

        const edit = edits[sheetRow.id];
        const patched = getPatchedPrice(base, edit);
        const edited = isCellEdited(edit, colDef.id);
        const hasNotice = edit?.notice != null;
        const soldOut = patched.outOfStockAt != null;
        const themeOverride = cellThemeOverride(
          colDef.id,
          edited,
          hasNotice,
          soldOut,
          colDef.readOnly,
        );

        if (colDef.id === 'outOfStock') {
          return {
            kind: GridCellKind.Boolean,
            data: soldOut,
            copyData: soldOut ? 'TRUE' : 'FALSE',
            allowOverlay: false,
            readonly: false,
            contentAlign: 'center',
            themeOverride,
          };
        }

        const displayData = cellText(
          patched,
          colDef.id,
          sheetRow.no,
          rates,
          categoryNames,
        );
        const copyData = cellCopyText(
          patched,
          colDef.id,
          sheetRow.no,
          rates,
          categoryNames,
        );

        return {
          kind: GridCellKind.Text,
          data: copyData,
          displayData,
          copyData,
          allowOverlay: false,
          readonly: colDef.readOnly,
          contentAlign: colDef.align,
          themeOverride,
        };
      },
      [columns, rows, pricesById, edits, rates, categoryNames, getPatchedPrice],
    );

    const handleColumnResize = useCallback(
      (column: GridColumn, newSize: number) => {
        const id = column.id as SheetColumnId | undefined;
        if (id == null) return;
        setColumnWidths((prev) =>
          prev[id] === newSize ? prev : { ...prev, [id]: newSize },
        );
      },
      [],
    );

    const handleGridSelectionChange = useCallback(
      (next: GridSelection) => {
        setSelectionSync(next);
      },
      [setSelectionSync],
    );

    const handleCellActivated = useCallback(
      ([col, row]: Item) => {
        const colDef = columnsRef.current[col];
        if (colDef == null) return;
        if (colDef.id === 'rate' || colDef.id === 'category') {
          openPicker(col, row);
          return;
        }
        openEditor(col, row, 'edit', true);
      },
      [openEditor, openPicker],
    );

    const handleCellsEdited = useCallback(
      (newValues: readonly EditListItem[]) => {
        const changes: CellChange[] = [];
        const currentRows = rowsRef.current;
        const currentCols = columnsRef.current;

        for (let i = 0; i < newValues.length; i += 1) {
          const {
            location: [col, row],
            value,
          } = newValues[i];
          if (value.kind !== GridCellKind.Boolean) continue;
          if (currentCols[col]?.id !== 'outOfStock') continue;
          const sheetRow = currentRows[row];
          if (sheetRow == null || sheetRow.kind !== 'price') continue;
          changes.push({
            id: sheetRow.id,
            field: 'outOfStock',
            value: value.data === true,
          });
        }

        if (changes.length > 0) {
          onChangeRef.current(changes);
        }
        return true;
      },
      [],
    );

    const handleFillPattern = useCallback((event: FillPatternEventArgs) => {
      event.preventDefault();
      const changes = fillChanges(
        rowsRef.current,
        event.patternSource,
        event.fillDestination,
        pricesByIdRef.current,
        editsRef.current,
        columnsRef.current,
      );
      if (changes.length > 0) {
        onChangeRef.current(changes);
      }
    }, []);

    const handleDelete = useCallback((sel: GridSelection) => {
      const ranges = selectionToRanges(sel, rowsRef.current.length);
      const changes = clearSaleChanges(
        rowsRef.current,
        ranges,
        pricesByIdRef.current,
        editsRef.current,
        columnsRef.current,
      );
      if (changes.length > 0) {
        onChangeRef.current(changes);
      }
      return false;
    }, []);

    const handlePaste = useCallback(
      (target: Item, values: readonly (readonly string[])[]) => {
        const currentRange = selectionRef.current.current?.range ?? null;
        const { changes, invalid } = pasteChanges(
          rowsRef.current,
          target,
          values,
          currentRange,
          ratesRef.current,
          categoryNamesRef.current,
          columnsRef.current,
        );
        if (changes.length > 0) {
          onChangeRef.current(changes);
        }
        if (invalid.length > 0) {
          onInvalidRef.current(invalid[0]);
        }
        return false;
      },
      [],
    );

    const handleVisibleRegionChanged = useCallback(
      (
        region: Rectangle,
        _tx: number,
        _ty: number,
        extras: { freezeRegions?: readonly Rectangle[] },
      ) => {
        const edit = activeEditRef.current;
        if (edit == null) return;

        if (prevColumnsKeyRef.current !== latestColumnsKeyRef.current) {
          commitEdit({ refocusGrid: false });
          return;
        }

        const inY = edit.row >= region.y && edit.row < region.y + region.height;
        const inFrozenX = edit.col < FREEZE_COLUMNS;
        const inMainX =
          edit.col >= region.x && edit.col < region.x + region.width;
        const inFreeze =
          inFrozenX &&
          (extras.freezeRegions == null || extras.freezeRegions.length > 0);

        if (!inY || (!inFreeze && !inMainX)) {
          commitEdit({ refocusGrid: true });
          return;
        }

        const bounds = dataEditorRef.current?.getBounds(edit.col, edit.row);
        const wrapper = wrapperRef.current;
        if (bounds == null || wrapper == null) {
          commitEdit({ refocusGrid: true });
          return;
        }

        const wrapRect = wrapper.getBoundingClientRect();
        const topVisible = bounds.y >= wrapRect.top + HEADER_HEIGHT - 1;
        const bottomVisible = bounds.y + bounds.height <= wrapRect.bottom + 1;

        if (!topVisible || !bottomVisible) {
          commitEdit({ refocusGrid: true });
          return;
        }

        const colDef = columnsRef.current[edit.col];
        if (colDef == null) {
          commitEdit({ refocusGrid: true });
          return;
        }

        positionInput(bounds, colDef.align);
      },
      [commitEdit, positionInput],
    );

    const handleWrapperMouseDownCapture = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        if (activeEditRef.current == null) return;
        if (e.target === inputRef.current) return;
        ignoreCanvasFocusRef.current = false;
        commitEdit({ refocusGrid: false });
      },
      [commitEdit],
    );

    const handleWrapperKeyDownCapture = useCallback(
      (e: React.KeyboardEvent<HTMLDivElement>) => {
        // When editing, let the focused input handle its own keys.
        if (activeEditRef.current != null) return;

        const current = selectionRef.current.current;
        if (current == null) return;

        const [col, row] = current.cell;
        const currentRows = rowsRef.current;
        const currentCols = columnsRef.current;
        const colDef = currentCols[col];
        if (colDef == null) return;

        // Fill down (Ctrl+D) and fill right (Ctrl+R).
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
          const isD = e.key === 'd' || e.key === 'D' || e.code === 'KeyD';
          const isR = e.key === 'r' || e.key === 'R' || e.code === 'KeyR';
          if (isD) {
            e.preventDefault();
            e.stopPropagation();
            const range = current.range;
            if (range.height > 1) {
              const source: GridRect = {
                x: range.x,
                y: range.y,
                width: range.width,
                height: 1,
              };
              const changes = fillChanges(
                currentRows,
                source,
                range,
                pricesByIdRef.current,
                editsRef.current,
                currentCols,
              );
              if (changes.length > 0) onChangeRef.current(changes);
            }
            return;
          }
          if (isR) {
            e.preventDefault();
            e.stopPropagation();
            const range = current.range;
            if (range.width > 1) {
              const source: GridRect = {
                x: range.x,
                y: range.y,
                width: 1,
                height: range.height,
              };
              const changes = fillChanges(
                currentRows,
                source,
                range,
                pricesByIdRef.current,
                editsRef.current,
                currentCols,
              );
              if (changes.length > 0) onChangeRef.current(changes);
            }
            return;
          }
          // Let Ctrl+Z/Y/S/F/H and Glide shortcuts pass through untouched.
          return;
        }

        if (e.ctrlKey || e.metaKey || e.altKey) return;

        const sheetRow = currentRows[row];
        if (sheetRow == null || sheetRow.kind !== 'price') return;
        if (colDef.readOnly) return;

        // Out-of-stock checkbox toggles with Space.
        if (colDef.id === 'outOfStock') {
          if (e.key === ' ' && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            if (e.repeat) return;

            const base = pricesByIdRef.current.get(sheetRow.id);
            if (base == null) return;
            const currentVal =
              getPatchedPrice(base, editsRef.current[sheetRow.id])
                .outOfStockAt != null;
            const nextVal = !currentVal;

            const ranges = selectionToRanges(
              selectionRef.current,
              currentRows.length,
            );
            const ids = selectedIdsInColumn(
              currentRows,
              ranges,
              col,
              row,
              currentCols,
            );
            const changes: CellChange[] = ids.map((id) => ({
              id,
              field: 'outOfStock',
              value: nextVal,
            }));
            if (changes.length > 0) {
              onChangeRef.current(changes);
            }
          }
          return;
        }

        const isF2 = e.key === 'F2' && !e.shiftKey;
        const isEnter = e.key === 'Enter' && !e.shiftKey;
        const isIme =
          e.nativeEvent.isComposing ||
          e.key === 'Process' ||
          e.key === 'Dead' ||
          e.keyCode === 229;
        const isPrintable = e.key.length === 1;

        // Rate and category open the external picker on F2, Enter, or typing.
        if (colDef.id === 'rate' || colDef.id === 'category') {
          if (isF2 || isEnter || isPrintable || isIme) {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) {
              openPicker(col, row);
            }
          }
          return;
        }

        if (isF2 || isEnter) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) {
            openEditor(col, row, 'edit');
          }
          return;
        }

        // Printable key or IME start: focus the always-mounted input synchronously
        // without preventDefault so the browser inserts the character directly.
        if (isPrintable || isIme) {
          if (openEditor(col, row, 'type')) {
            e.stopPropagation();
          }
        }
      },
      [getPatchedPrice, openEditor, openPicker],
    );

    const handleInputKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLInputElement>) => {
        const edit = activeEditRef.current;
        if (edit == null) return;

        // Do not intercept keys during IME composition.
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;

        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cancelEdit();
          return;
        }

        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          if (e.ctrlKey || e.metaKey) {
            commitEdit({ fillSelection: true, refocusGrid: true });
          } else if (e.shiftKey) {
            commitEdit({ move: [0, -1], refocusGrid: true });
          } else {
            commitEdit({ move: [0, 1], refocusGrid: true });
          }
          return;
        }

        if (e.key === 'Tab') {
          e.preventDefault();
          e.stopPropagation();
          commitEdit({
            move: [e.shiftKey ? -1 : 1, 0],
            refocusGrid: true,
          });
          return;
        }

        if (e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          commitEdit({ move: [0, -1], refocusGrid: true });
          return;
        }

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          commitEdit({ move: [0, 1], refocusGrid: true });
          return;
        }

        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.stopPropagation();
          if (edit.mode === 'type') {
            e.preventDefault();
            commitEdit({
              move: [e.key === 'ArrowLeft' ? -1 : 1, 0],
              refocusGrid: true,
            });
          }
        }
      },
      [cancelEdit, commitEdit],
    );

    const handleInputBlur = useCallback(
      (e: React.FocusEvent<HTMLInputElement>) => {
        if (activeEditRef.current == null) return;
        const related = e.relatedTarget as Node | null;
        if (
          ignoreCanvasFocusRef.current &&
          related != null &&
          wrapperRef.current?.contains(related)
        ) {
          inputRef.current?.focus({ preventScroll: true });
          return;
        }
        commitEdit({ refocusGrid: false });
      },
      [commitEdit],
    );

    return (
      <div
        ref={wrapperRef}
        onKeyDownCapture={handleWrapperKeyDownCapture}
        onMouseDownCapture={handleWrapperMouseDownCapture}
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          overflow: 'hidden',
        }}
      >
        <DataEditor
          ref={dataEditorRef}
          width="100%"
          height="100%"
          columns={gridColumns}
          rows={rows.length}
          getCellContent={getCellContent}
          gridSelection={selection}
          onGridSelectionChange={handleGridSelectionChange}
          freezeColumns={Math.min(FREEZE_COLUMNS, columns.length)}
          rangeSelect="multi-rect"
          columnSelect="multi"
          rowSelect="none"
          rowMarkers="none"
          rowHeight={ROW_HEIGHT}
          headerHeight={HEADER_HEIGHT}
          fillHandle
          getCellsForSelection
          smoothScrollX
          smoothScrollY
          verticalBorder
          theme={GRID_THEME}
          highlightRegions={highlightRegions}
          editOnType={false}
          cellActivationBehavior="double-click"
          keybindings={KEYBINDINGS}
          onColumnResize={handleColumnResize}
          onCellActivated={handleCellActivated}
          onCellsEdited={handleCellsEdited}
          onFillPattern={handleFillPattern}
          onDelete={handleDelete}
          onPaste={handlePaste}
          onVisibleRegionChanged={handleVisibleRegionChanged}
        />
        <input
          ref={inputRef}
          type="text"
          aria-label="Cell editor"
          onKeyDown={handleInputKeyDown}
          onBlur={handleInputBlur}
          style={{
            position: 'absolute',
            left: -9999,
            top: -9999,
            width: 0,
            height: ROW_HEIGHT,
            opacity: 0,
            pointerEvents: 'none',
            zIndex: 10,
            boxSizing: 'border-box',
            padding: '0 6px',
            margin: 0,
            border: '2px solid #217346',
            borderRadius: 0,
            outline: 'none',
            backgroundColor: '#FFFFFF',
            color: '#1A1A1A',
            fontSize: '16px',
            fontWeight: 600,
            fontFamily:
              'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            lineHeight: `${ROW_HEIGHT - 4}px`,
          }}
        />
      </div>
    );
  },
);

export default SheetGrid;
