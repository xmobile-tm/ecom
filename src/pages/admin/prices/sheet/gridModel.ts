/* eslint-disable no-continue */
import { rateForPrice } from '@/lib/dollarRates';
import { regularPriceOf } from '@/pages/lib/priceDisplay';

import { parseAmountInput } from './amounts';
import { applyPatch } from './edits';
import type { SheetRow } from './rows';
import type {
  CellChange,
  SheetEdits,
  SheetField,
  SheetPrice,
  SheetRate,
} from './types';

export type SheetColumnId =
  | 'no'
  | 'name'
  | 'tmt'
  | 'usd'
  | 'tkm'
  | 'rate'
  | 'display'
  | 'sale'
  | 'category'
  | 'outOfStock';

export interface SheetColumnDef {
  readonly id: SheetColumnId;
  readonly field: SheetField | null;
  readonly readOnly: boolean;
  readonly money: boolean;
  readonly align: 'left' | 'right' | 'center';
  readonly defaultWidth: number;
}

export const COLUMNS: readonly SheetColumnDef[] = [
  {
    id: 'no',
    field: null,
    readOnly: true,
    money: false,
    align: 'right',
    defaultWidth: 65,
  },
  {
    id: 'name',
    field: 'name',
    readOnly: false,
    money: false,
    align: 'left',
    defaultWidth: 438,
  },
  {
    id: 'tmt',
    field: 'tmt',
    readOnly: false,
    money: true,
    align: 'right',
    defaultWidth: 125,
  },
  {
    id: 'usd',
    field: 'usd',
    readOnly: false,
    money: true,
    align: 'right',
    defaultWidth: 120,
  },
  {
    id: 'tkm',
    field: null,
    readOnly: true,
    money: true,
    align: 'right',
    defaultWidth: 140,
  },
  {
    id: 'rate',
    field: 'rate',
    readOnly: false,
    money: false,
    align: 'right',
    defaultWidth: 98,
  },
  {
    id: 'display',
    field: 'display',
    readOnly: false,
    money: true,
    align: 'right',
    defaultWidth: 163,
  },
  {
    id: 'sale',
    field: 'sale',
    readOnly: false,
    money: true,
    align: 'right',
    defaultWidth: 188,
  },
  {
    id: 'category',
    field: 'category',
    readOnly: false,
    money: false,
    align: 'left',
    defaultWidth: 238,
  },
  {
    id: 'outOfStock',
    field: 'outOfStock',
    readOnly: false,
    money: false,
    align: 'center',
    defaultWidth: 163,
  },
] as const;

export const COLUMN_INDEX: Readonly<Record<SheetColumnId, number>> = {
  no: 0,
  name: 1,
  tmt: 2,
  usd: 3,
  tkm: 4,
  rate: 5,
  display: 6,
  sale: 7,
  category: 8,
  outOfStock: 9,
};

export function visibleColumns(
  hidden: ReadonlySet<SheetColumnId>,
): readonly SheetColumnDef[] {
  return COLUMNS.filter(
    (col) => col.id === 'no' || col.id === 'name' || !hidden.has(col.id),
  );
}

export interface GridRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PasteResult {
  changes: CellChange[];
  invalid: string[];
}

export interface SelectionSummary {
  ids: string[];
  count: number;
  sum: number | null;
}

const MAX_AMOUNT = 1e9;
const PLAIN_DECIMAL = /^[0-9]+(\.[0-9]+)?$/;

function round2(n: number): number {
  const scaled = Math.abs(n) < 1e12 ? Number((n * 100).toFixed(6)) : n * 100;
  const rounded = Math.round(scaled) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function isPositiveAmount(n: number): boolean {
  return (
    Number.isFinite(n) &&
    n > 0 &&
    n <= MAX_AMOUNT &&
    PLAIN_DECIMAL.test(String(n))
  );
}

function parseFiniteMoney(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'nan') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

export function formatMoney(n: number): string {
  const rounded = round2(n);
  const sign = rounded < 0 ? '-' : '';
  const absStr = String(Math.abs(rounded));
  const dot = absStr.indexOf('.');
  const intPart = dot === -1 ? absStr : absStr.slice(0, dot);
  const fracPart = dot === -1 ? '' : absStr.slice(dot);
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${grouped}${fracPart}`;
}

function formatRawMoney(n: number): string {
  return String(round2(n));
}

function moneyNumberOf(
  price: SheetPrice,
  columnId: SheetColumnId,
): number | null {
  switch (columnId) {
    case 'tmt':
      return parseFiniteMoney(price.priceInTmt);
    case 'usd':
      return parseFiniteMoney(price.price);
    case 'tkm': {
      const tmt = parseFiniteMoney(price.priceInTmt);
      return tmt === null ? null : round2(tmt * 5);
    }
    case 'display':
      return parseFiniteMoney(regularPriceOf(price));
    case 'sale':
      return parseFiniteMoney(price.salePriceTmt);
    default:
      return null;
  }
}

export function cellText(
  price: SheetPrice,
  columnId: SheetColumnId,
  no: number,
  rates: readonly SheetRate[],
  categoryNames: ReadonlyMap<string, string>,
): string {
  switch (columnId) {
    case 'no':
      return String(no);
    case 'name':
      return price.name ?? '';
    case 'tmt':
    case 'usd':
    case 'tkm':
    case 'display':
    case 'sale': {
      const n = moneyNumberOf(price, columnId);
      return n === null ? '' : formatMoney(n);
    }
    case 'rate': {
      const r = rateForPrice(price, rates as SheetRate[]);
      return r != null ? String(r.rate) : '';
    }
    case 'category':
      return price.categoryId != null
        ? categoryNames.get(price.categoryId) ?? ''
        : '';
    case 'outOfStock':
      return price.outOfStockAt != null ? 'TRUE' : 'FALSE';
    default:
      return '';
  }
}

export function cellCopyText(
  price: SheetPrice,
  columnId: SheetColumnId,
  no: number,
  rates: readonly SheetRate[],
  categoryNames: ReadonlyMap<string, string>,
): string {
  switch (columnId) {
    case 'no':
      return String(no);
    case 'name':
      return price.name ?? '';
    case 'tmt':
    case 'usd':
    case 'tkm':
    case 'display':
    case 'sale': {
      const n = moneyNumberOf(price, columnId);
      return n === null ? '' : formatRawMoney(n);
    }
    case 'rate': {
      const r = rateForPrice(price, rates as SheetRate[]);
      return r != null ? String(r.rate) : '';
    }
    case 'category':
      return price.categoryId != null
        ? categoryNames.get(price.categoryId) ?? ''
        : '';
    case 'outOfStock':
      return price.outOfStockAt != null ? 'TRUE' : 'FALSE';
    default:
      return '';
  }
}

function matchRateId(raw: string, rates: readonly SheetRate[]): number | null {
  const lower = raw.toLowerCase();
  const byName = rates.filter((r) => r.name.trim().toLowerCase() === lower);
  if (byName.length === 1) return byName[0].id;
  if (byName.length > 1) return null;

  const num = parseAmountInput(raw);
  if (typeof num !== 'number' || !Number.isFinite(num)) return null;
  const byNumber = rates.filter((r) => r.rate === num);
  if (byNumber.length === 1) return byNumber[0].id;
  return null;
}

function matchCategoryId(
  raw: string,
  categoryNames?: ReadonlyMap<string, string>,
): string | null {
  if (categoryNames == null || categoryNames.size === 0) return null;
  const lower = raw.toLowerCase();
  const ciMatches: Array<[string, string]> = [];
  categoryNames.forEach((name, id) => {
    if (name.trim().toLowerCase() === lower) {
      ciMatches.push([id, name.trim()]);
    }
  });
  if (ciMatches.length === 1) return ciMatches[0][0];
  if (ciMatches.length > 1) {
    const exact = ciMatches.filter(([, name]) => name === raw);
    if (exact.length === 1) return exact[0][0];
  }
  return null;
}

export function toChange(
  id: string,
  columnId: SheetColumnId,
  raw: string,
  rates: readonly SheetRate[],
  categoryNames?: ReadonlyMap<string, string>,
): CellChange | null | 'invalid' {
  switch (columnId) {
    case 'no':
    case 'tkm':
      return null;

    case 'name': {
      const trimmed = raw.trim();
      if (trimmed === '') return null;
      return { id, field: 'name', value: trimmed };
    }

    case 'usd':
    case 'tmt':
    case 'display': {
      const parsed = parseAmountInput(raw);
      if (parsed === null) return null;
      if (parsed === undefined || !isPositiveAmount(parsed)) return 'invalid';
      return { id, field: columnId, value: parsed };
    }

    case 'sale': {
      const parsed = parseAmountInput(raw);
      if (parsed === null) return { id, field: 'sale', value: null };
      if (parsed === undefined || !isPositiveAmount(parsed)) return 'invalid';
      return { id, field: 'sale', value: parsed };
    }

    case 'rate': {
      const trimmed = raw.trim();
      if (trimmed === '') return null;
      const rateId = matchRateId(trimmed, rates);
      if (rateId === null) return 'invalid';
      return { id, field: 'rate', value: rateId };
    }

    case 'category': {
      const trimmed = raw.trim();
      if (trimmed === '') return null;
      const catId = matchCategoryId(trimmed, categoryNames);
      if (catId === null) return 'invalid';
      return { id, field: 'category', value: catId };
    }

    case 'outOfStock': {
      const trimmed = raw.trim();
      if (trimmed === '') return null;
      const upper = trimmed.toUpperCase();
      if (upper === 'TRUE' || upper === '1') {
        return { id, field: 'outOfStock', value: true };
      }
      if (upper === 'FALSE' || upper === '0') {
        return { id, field: 'outOfStock', value: false };
      }
      return 'invalid';
    }

    default:
      return null;
  }
}

function collectSectionTitles(rows: readonly SheetRow[]): Set<string> {
  const titles = new Set<string>();
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row.kind === 'section') {
      titles.add(row.title.trim());
    }
  }
  return titles;
}

export function pasteChanges(
  rows: readonly SheetRow[],
  target: readonly [col: number, row: number],
  values: readonly (readonly string[])[],
  selectionRange: Readonly<GridRect> | null,
  rates: readonly SheetRate[],
  categoryNames?: ReadonlyMap<string, string>,
  columns: readonly SheetColumnDef[] = COLUMNS,
): PasteResult {
  // Strip trailing empty rows produced by Excel's trailing newline.
  let end = values.length;
  while (end > 0 && values[end - 1].length === 0) {
    end -= 1;
  }
  if (end === 0) return { changes: [], invalid: [] };

  const cleaned = values.slice(0, end);
  const srcH = cleaned.length;
  let srcW = 0;
  for (let i = 0; i < srcH; i += 1) {
    if (cleaned[i].length > srcW) srcW = cleaned[i].length;
  }
  if (srcW === 0) return { changes: [], invalid: [] };

  const startX = selectionRange != null ? selectionRange.x : target[0];
  const startY = selectionRange != null ? selectionRange.y : target[1];

  const canTile =
    selectionRange != null &&
    (selectionRange.width > 1 || selectionRange.height > 1) &&
    selectionRange.width % srcW === 0 &&
    selectionRange.height % srcH === 0;

  const destW = canTile ? selectionRange.width : srcW;
  const destH = canTile ? selectionRange.height : srcH;

  const sectionTitles = collectSectionTitles(rows);

  const validDxs: number[] = [];
  const moneyDxs: number[] = [];
  let nameDx = -1;
  for (let dx = 0; dx < destW; dx += 1) {
    const colIdx = startX + dx;
    if (colIdx < 0 || colIdx >= columns.length) continue;
    validDxs.push(dx);
    const colDef = columns[colIdx];
    if (colDef.money) moneyDxs.push(dx);
    if (colDef.id === 'name' && nameDx === -1) nameDx = dx;
  }

  const allMoneyEmpty = (srcRow: readonly string[]): boolean =>
    moneyDxs.every((dx) => (srcRow[dx % srcW] ?? '').trim() === '');

  const allMoneyNonNumeric = (srcRow: readonly string[]): boolean =>
    moneyDxs.every((dx) => {
      const raw = (srcRow[dx % srcW] ?? '').trim();
      if (raw === '') return true;
      const parsed = parseAmountInput(raw);
      return (
        parsed === null || parsed === undefined || !isPositiveAmount(parsed)
      );
    });

  const nameIsSectionTitle = (srcRow: readonly string[]): boolean =>
    nameDx !== -1 && sectionTitles.has((srcRow[nameDx % srcW] ?? '').trim());

  const isRowEntirelyEmpty = (srcRow: readonly string[]): boolean =>
    validDxs.every((dx) => (srcRow[dx % srcW] ?? '').trim() === '');

  // A source row is "blank" when its pasted money cells are empty (or, for a
  // name-only paste, its text matches a section title). A named banner row
  // whose money cells contain non-numeric header labels also counts as blank.
  const isBlankSourceRow = (srcRow: readonly string[]): boolean => {
    if (moneyDxs.length > 0) {
      return (
        allMoneyEmpty(srcRow) ||
        (nameIsSectionTitle(srcRow) && allMoneyNonNumeric(srcRow))
      );
    }
    if (nameDx !== -1) {
      return nameIsSectionTitle(srcRow) || isRowEntirelyEmpty(srcRow);
    }
    return isRowEntirelyEmpty(srcRow);
  };

  const isNamedBannerRow = (srcRow: readonly string[]): boolean =>
    nameIsSectionTitle(srcRow) &&
    (moneyDxs.length === 0 ||
      allMoneyEmpty(srcRow) ||
      allMoneyNonNumeric(srcRow));

  let allSectionsAligned = true;
  let hasMisalignedNamedBanner = false;
  for (let dy = 0; dy < destH; dy += 1) {
    const rowIdx = startY + dy;
    if (rowIdx < 0 || rowIdx >= rows.length) continue;
    const row = rows[rowIdx];
    const srcRow = cleaned[dy % srcH];
    if (row.kind === 'section') {
      if (!isBlankSourceRow(srcRow)) {
        allSectionsAligned = false;
      }
    } else if (isNamedBannerRow(srcRow)) {
      hasMisalignedNamedBanner = true;
    }
  }

  const changes: CellChange[] = [];
  const invalid: string[] = [];

  const applyRowToPrice = (priceId: string, srcRow: readonly string[]) => {
    for (let i = 0; i < validDxs.length; i += 1) {
      const dx = validDxs[i];
      const colDef = columns[startX + dx];
      if (colDef.readOnly) continue;

      const raw = srcRow[dx % srcW];
      if (raw === undefined) continue;
      if (colDef.id === 'name' && sectionTitles.has(raw.trim())) continue;

      const result = toChange(priceId, colDef.id, raw, rates, categoryNames);
      if (result === 'invalid') {
        invalid.push(raw);
      } else if (result !== null) {
        changes.push(result);
      }
    }
  };

  if (allSectionsAligned && !hasMisalignedNamedBanner) {
    for (let dy = 0; dy < destH; dy += 1) {
      const rowIdx = startY + dy;
      if (rowIdx < 0 || rowIdx >= rows.length) continue;
      const row = rows[rowIdx];
      if (row.kind !== 'price') continue;
      applyRowToPrice(row.id, cleaned[dy % srcH]);
    }
    return { changes, invalid };
  }

  let firstFilled = -1;
  let lastFilled = -1;
  for (let i = 0; i < srcH; i += 1) {
    if (!isRowEntirelyEmpty(cleaned[i])) {
      if (firstFilled === -1) firstFilled = i;
      lastFilled = i;
    }
  }

  const filtered: (readonly string[])[] = [];
  for (let i = 0; i < srcH; i += 1) {
    const srcRow = cleaned[i];
    const isEmptySpacerBetweenFilled =
      nameDx === -1 &&
      isRowEntirelyEmpty(srcRow) &&
      i > firstFilled &&
      i < lastFilled;
    if (isNamedBannerRow(srcRow) || isEmptySpacerBetweenFilled) {
      continue;
    }
    filtered.push(srcRow);
  }
  if (filtered.length === 0) return { changes: [], invalid: [] };

  let srcIdx = 0;
  if (canTile) {
    const endY = Math.min(rows.length, startY + destH);
    for (let rowIdx = Math.max(0, startY); rowIdx < endY; rowIdx += 1) {
      const row = rows[rowIdx];
      if (row.kind !== 'price') continue;
      applyRowToPrice(row.id, filtered[srcIdx % filtered.length]);
      srcIdx += 1;
    }
  } else {
    for (
      let rowIdx = Math.max(0, startY);
      rowIdx < rows.length && srcIdx < filtered.length;
      rowIdx += 1
    ) {
      const row = rows[rowIdx];
      if (row.kind !== 'price') continue;
      applyRowToPrice(row.id, filtered[srcIdx]);
      srcIdx += 1;
    }
  }

  return { changes, invalid };
}

function posMod(a: number, m: number): number {
  return ((a % m) + m) % m;
}

function fillCellChange(
  destId: string,
  destCol: SheetColumnDef,
  srcPrice: SheetPrice,
  srcCol: SheetColumnDef,
): CellChange | null {
  if (destCol.readOnly || destCol.field === null) return null;

  if (destCol.id === srcCol.id) {
    switch (destCol.id) {
      case 'name':
        return srcPrice.name.trim() !== ''
          ? { id: destId, field: 'name', value: srcPrice.name }
          : null;
      case 'rate':
        return {
          id: destId,
          field: 'rate',
          value: srcPrice.dollarRateId ?? null,
        };
      case 'category':
        return {
          id: destId,
          field: 'category',
          value: srcPrice.categoryId ?? null,
        };
      case 'outOfStock':
        return {
          id: destId,
          field: 'outOfStock',
          value: srcPrice.outOfStockAt != null,
        };
      case 'sale': {
        const n = moneyNumberOf(srcPrice, 'sale');
        if (n === null) return { id: destId, field: 'sale', value: null };
        const rounded = round2(n);
        return isPositiveAmount(rounded)
          ? { id: destId, field: 'sale', value: rounded }
          : null;
      }
      case 'usd':
      case 'tmt':
      case 'display': {
        const n = moneyNumberOf(srcPrice, destCol.id);
        if (n === null) return null;
        const rounded = round2(n);
        return isPositiveAmount(rounded)
          ? { id: destId, field: destCol.id, value: rounded }
          : null;
      }
      default:
        return null;
    }
  }

  // Cross-column fill only transfers numeric values between money columns.
  if (destCol.money && srcCol.money) {
    const n = moneyNumberOf(srcPrice, srcCol.id);
    if (destCol.id === 'sale') {
      if (n === null) return { id: destId, field: 'sale', value: null };
      const rounded = round2(n);
      return isPositiveAmount(rounded)
        ? { id: destId, field: 'sale', value: rounded }
        : null;
    }
    if (n === null) return null;
    const rounded = round2(n);
    return isPositiveAmount(rounded)
      ? { id: destId, field: destCol.field, value: rounded }
      : null;
  }

  return null;
}

export function fillChanges(
  rows: readonly SheetRow[],
  source: Readonly<GridRect>,
  destination: Readonly<GridRect>,
  pricesById: ReadonlyMap<string, SheetPrice>,
  edits: SheetEdits,
  columns: readonly SheetColumnDef[] = COLUMNS,
): CellChange[] {
  if (
    source.width <= 0 ||
    source.height <= 0 ||
    destination.width <= 0 ||
    destination.height <= 0
  ) {
    return [];
  }

  const srcEndX = source.x + source.width;
  const srcEndY = source.y + source.height;
  const destEndX = destination.x + destination.width;
  const destEndY = destination.y + destination.height;

  const srcPriceIds: string[] = [];
  const spanStart = Math.max(0, Math.min(source.y, destination.y));
  const spanEnd = Math.min(rows.length, Math.max(srcEndY, destEndY));
  const pricePosByRow = new Map<number, number>();
  let pricePos = 0;
  let srcFirstPricePos = -1;

  for (let r = spanStart; r < spanEnd; r += 1) {
    const row = rows[r];
    if (row != null && row.kind === 'price') {
      pricePosByRow.set(r, pricePos);
      if (r >= source.y && r < srcEndY) {
        if (srcFirstPricePos === -1) srcFirstPricePos = pricePos;
        srcPriceIds.push(row.id);
      }
      pricePos += 1;
    }
  }
  if (srcPriceIds.length === 0 || srcFirstPricePos === -1) return [];

  const sectionTitles = collectSectionTitles(rows);

  const patchedCache = new Map<string, SheetPrice>();
  const getPatched = (id: string): SheetPrice | null => {
    const cached = patchedCache.get(id);
    if (cached !== undefined) return cached;
    const base = pricesById.get(id);
    if (base == null) return null;
    const patched = applyPatch(base, edits[id]);
    patchedCache.set(id, patched);
    return patched;
  };

  const changes: CellChange[] = [];

  for (let rowIdx = destination.y; rowIdx < destEndY; rowIdx += 1) {
    if (rowIdx < 0 || rowIdx >= rows.length) continue;
    const destRow = rows[rowIdx];
    if (destRow.kind !== 'price') continue;

    const destPricePos = pricePosByRow.get(rowIdx)!;
    const srcId =
      srcPriceIds[posMod(destPricePos - srcFirstPricePos, srcPriceIds.length)];

    const srcPrice = getPatched(srcId);
    if (srcPrice == null) continue;

    for (let colIdx = destination.x; colIdx < destEndX; colIdx += 1) {
      if (colIdx < 0 || colIdx >= columns.length) continue;
      if (
        colIdx >= source.x &&
        colIdx < srcEndX &&
        rowIdx >= source.y &&
        rowIdx < srcEndY
      ) {
        continue;
      }

      const destCol = columns[colIdx];
      if (destCol.readOnly) continue;

      const srcColIdx = source.x + posMod(colIdx - source.x, source.width);
      const srcCol = columns[srcColIdx];
      if (srcCol == null) continue;

      const change = fillCellChange(destRow.id, destCol, srcPrice, srcCol);
      if (
        change !== null &&
        !(
          change.field === 'name' &&
          typeof change.value === 'string' &&
          sectionTitles.has(change.value.trim())
        )
      ) {
        changes.push(change);
      }
    }
  }

  return changes;
}

type BulkField = 'usd' | 'tmt' | 'display' | 'sale';

function isBulkField(colId: SheetColumnId): colId is BulkField {
  return (
    colId === 'usd' ||
    colId === 'tmt' ||
    colId === 'display' ||
    colId === 'sale'
  );
}

export function bulkChanges(
  rows: readonly SheetRow[],
  ranges: readonly Readonly<GridRect>[],
  op: (value: number) => number,
  pricesById: ReadonlyMap<string, SheetPrice>,
  edits: SheetEdits,
  columns: readonly SheetColumnDef[] = COLUMNS,
): CellChange[] {
  const fieldsByRow = new Map<number, Set<BulkField>>();

  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i];
    const startY = Math.max(0, r.y);
    const endY = Math.min(rows.length, r.y + r.height);
    const startX = Math.max(0, r.x);
    const endX = Math.min(columns.length, r.x + r.width);

    for (let rowIdx = startY; rowIdx < endY; rowIdx += 1) {
      if (rows[rowIdx].kind !== 'price') continue;
      for (let colIdx = startX; colIdx < endX; colIdx += 1) {
        const colId = columns[colIdx].id;
        if (!isBulkField(colId)) continue;
        let set = fieldsByRow.get(rowIdx);
        if (set === undefined) {
          set = new Set();
          fieldsByRow.set(rowIdx, set);
        }
        set.add(colId);
      }
    }
  }

  const orderedRows = Array.from(fieldsByRow.keys()).sort((a, b) => a - b);
  const changes: CellChange[] = [];

  for (let i = 0; i < orderedRows.length; i += 1) {
    const rowIdx = orderedRows[i];
    const row = rows[rowIdx];
    if (row.kind !== 'price') continue;

    const base = pricesById.get(row.id);
    if (base == null) continue;
    const patched = applyPatch(base, edits[row.id]);
    const fields = fieldsByRow.get(rowIdx)!;

    // When both USD and TMT are selected on a row, only USD changes.
    if (fields.has('usd') && fields.has('tmt')) {
      fields.delete('tmt');
    }

    const fieldOrder: BulkField[] = ['tmt', 'usd', 'display', 'sale'];
    for (let j = 0; j < fieldOrder.length; j += 1) {
      const field = fieldOrder[j];
      if (!fields.has(field)) continue;

      const current = moneyNumberOf(patched, field);
      if (current === null || !(current > 0)) continue;

      const next = op(current);
      if (!isPositiveAmount(next)) continue;

      changes.push({ id: row.id, field, value: next });
    }
  }

  return changes;
}

export function clearSaleChanges(
  rows: readonly SheetRow[],
  ranges: readonly Readonly<GridRect>[],
  pricesById: ReadonlyMap<string, SheetPrice>,
  edits: SheetEdits,
  columns: readonly SheetColumnDef[] = COLUMNS,
): CellChange[] {
  const saleCol = columns.findIndex((c) => c.id === 'sale');
  if (saleCol === -1) return [];
  const rowIndices = new Set<number>();

  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i];
    if (saleCol < r.x || saleCol >= r.x + r.width) continue;
    const startY = Math.max(0, r.y);
    const endY = Math.min(rows.length, r.y + r.height);
    for (let rowIdx = startY; rowIdx < endY; rowIdx += 1) {
      if (rows[rowIdx].kind === 'price') {
        rowIndices.add(rowIdx);
      }
    }
  }

  const ordered = Array.from(rowIndices).sort((a, b) => a - b);
  const changes: CellChange[] = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const row = rows[ordered[i]];
    if (row.kind !== 'price') continue;
    const base = pricesById.get(row.id);
    if (base == null) continue;
    const patched = applyPatch(base, edits[row.id]);
    if (patched.salePriceTmt != null && patched.salePriceTmt.trim() !== '') {
      changes.push({ id: row.id, field: 'sale', value: null });
    }
  }
  return changes;
}

export function summarizeSelection(
  rows: readonly SheetRow[],
  ranges: readonly Readonly<GridRect>[],
  pricesById: ReadonlyMap<string, SheetPrice>,
  edits: SheetEdits,
  columns: readonly SheetColumnDef[] = COLUMNS,
): SelectionSummary {
  const colsByRow = new Map<number, Set<number>>();

  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i];
    const startY = Math.max(0, r.y);
    const endY = Math.min(rows.length, r.y + r.height);
    const startX = Math.max(0, r.x);
    const endX = Math.min(columns.length, r.x + r.width);

    for (let rowIdx = startY; rowIdx < endY; rowIdx += 1) {
      if (rows[rowIdx].kind !== 'price') continue;
      let cols = colsByRow.get(rowIdx);
      if (cols === undefined) {
        cols = new Set();
        colsByRow.set(rowIdx, cols);
      }
      for (let colIdx = startX; colIdx < endX; colIdx += 1) {
        cols.add(colIdx);
      }
    }
  }

  const orderedRows = Array.from(colsByRow.keys()).sort((a, b) => a - b);
  const ids: string[] = [];
  let count = 0;
  let sum = 0;
  let hasNumeric = false;

  for (let i = 0; i < orderedRows.length; i += 1) {
    const rowIdx = orderedRows[i];
    const row = rows[rowIdx];
    if (row.kind !== 'price') continue;
    ids.push(row.id);

    const cols = colsByRow.get(rowIdx)!;
    count += cols.size;

    const base = pricesById.get(row.id);
    if (base == null) continue;
    let patched: SheetPrice | null = null;

    // eslint-disable-next-line no-loop-func
    cols.forEach((colIdx) => {
      const colDef = columns[colIdx];
      if (!colDef.money) return;
      if (patched === null) {
        patched = applyPatch(base, edits[row.id]);
      }
      const n = moneyNumberOf(patched, colDef.id);
      if (n !== null) {
        sum += n;
        hasNumeric = true;
      }
    });
  }

  return {
    ids,
    count,
    sum: hasNumeric ? round2(sum) : null,
  };
}

export function selectedIdsInColumn(
  rows: readonly SheetRow[],
  ranges: readonly Readonly<GridRect>[],
  col: number,
  fallbackRow?: number,
  columns: readonly SheetColumnDef[] = COLUMNS,
): string[] {
  if (col < 0 || col >= columns.length) return [];
  const rowIndices = new Set<number>();

  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i];
    if (col < r.x || col >= r.x + r.width) continue;
    const startY = Math.max(0, r.y);
    const endY = Math.min(rows.length, r.y + r.height);
    for (let rowIdx = startY; rowIdx < endY; rowIdx += 1) {
      if (rows[rowIdx].kind === 'price') {
        rowIndices.add(rowIdx);
      }
    }
  }

  if (
    fallbackRow !== undefined &&
    fallbackRow >= 0 &&
    fallbackRow < rows.length &&
    rows[fallbackRow].kind === 'price'
  ) {
    rowIndices.add(fallbackRow);
  }

  const ordered = Array.from(rowIndices).sort((a, b) => a - b);
  const ids: string[] = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const row = rows[ordered[i]];
    if (row.kind === 'price') ids.push(row.id);
  }
  return ids;
}
