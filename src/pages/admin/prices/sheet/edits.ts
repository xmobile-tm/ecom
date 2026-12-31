/* eslint-disable no-continue, no-restricted-syntax */
import { findDefaultRate, rateForPrice } from '@/lib/dollarRates';
import { BIG_CHANGE_RATIO } from '@/lib/priceSheetPlan';
import {
  baseOf,
  hasConflict,
  isApplied,
  SHEET_SAVE_CHUNK,
  type PriceBase,
  type PriceSheetPatch,
} from '@/lib/priceSheetSave';
import {
  parsePrice,
  pricesFromUsd,
  regularPriceOf,
  roundToDisplayTmt,
  salePriceOf,
  tmtFromUsd,
} from '@/pages/lib/priceDisplay';
import {
  isMoneyRevert,
  mergePriceEdit,
  PRICE_DOLLAR_IDX,
  PRICE_MANAT_IDX,
  type PriceEdit,
} from '@/pages/product/utils';

import type {
  CellChange,
  SheetEdit,
  SheetEdits,
  SheetPrice,
  SheetRate,
} from './types';

const HISTORY_CAP = 200;
const MAX_AMOUNT = 1e9;
const PLAIN_DECIMAL = /^[0-9]+(\.[0-9]+)?$/;

export interface HistoryStep {
  before: Record<string, SheetEdit | undefined>;
  after: Record<string, SheetEdit | undefined>;
}

export interface History {
  past: HistoryStep[];
  future: HistoryStep[];
}

export interface ReviewReason {
  id: string;
  big: boolean;
  saleEnds: boolean;
  fromTmt: string;
  toTmt: string;
  fromUsd: string;
  toUsd: string;
  fromShown: string;
  toShown: string;
  fromSale: string | null;
  toSale: string | null;
}

export interface SaveRequestItem {
  id: string;
  base: PriceBase;
  patch: PriceSheetPatch;
  rate?: number;
}

export interface MarkResultsInput {
  conflicts: SheetPrice[];
  missing: string[];
  saleInvalid: string[];
  choiceGone?: string[];
}

const PATCH_KEYS: (keyof PriceSheetPatch)[] = [
  'name',
  'price',
  'priceInTmt',
  'displayPriceTmt',
  'salePriceTmt',
  'categoryId',
  'dollarRateId',
  'isOutOfStock',
];

function sameNumberStr(a: string, b: string): boolean {
  const ta = a.trim();
  const tb = b.trim();
  if (ta === tb) return true;
  if (ta === '' || tb === '') return false;
  const na = Number(ta);
  const nb = Number(tb);
  return Number.isFinite(na) && Number.isFinite(nb) && na === nb;
}

function sameNullableNumberStr(a: string | null, b: string | null): boolean {
  const na = a == null || a.trim() === '' ? null : a;
  const nb = b == null || b.trim() === '' ? null : b;
  if (na == null && nb == null) return true;
  if (na == null || nb == null) return false;
  return sameNumberStr(na, nb);
}

function isPlainPositiveDecimal(
  value: string | null | undefined,
): value is string {
  return value != null && PLAIN_DECIMAL.test(value) && Number(value) > 0;
}

function isValidAmount(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= MAX_AMOUNT &&
    PLAIN_DECIMAL.test(String(value))
  );
}

function extractPatch(merged: PriceEdit): PriceSheetPatch {
  const patch: PriceSheetPatch = {};
  if (merged.name !== undefined) patch.name = merged.name;
  if (
    typeof merged.price === 'string' &&
    isPlainPositiveDecimal(merged.price)
  ) {
    patch.price = merged.price;
  }
  if (
    typeof merged.priceInTmt === 'string' &&
    isPlainPositiveDecimal(merged.priceInTmt)
  ) {
    patch.priceInTmt = merged.priceInTmt;
  }
  if ('displayPriceTmt' in merged && merged.displayPriceTmt !== undefined) {
    if (
      merged.displayPriceTmt === null ||
      isPlainPositiveDecimal(merged.displayPriceTmt)
    ) {
      patch.displayPriceTmt = merged.displayPriceTmt;
    }
  }
  if ('salePriceTmt' in merged && merged.salePriceTmt !== undefined) {
    if (
      merged.salePriceTmt === null ||
      isPlainPositiveDecimal(merged.salePriceTmt)
    ) {
      patch.salePriceTmt = merged.salePriceTmt;
    }
  }
  if ('categoryId' in merged && merged.categoryId !== undefined) {
    patch.categoryId = merged.categoryId;
  }
  if ('dollarRateId' in merged && merged.dollarRateId !== undefined) {
    patch.dollarRateId = merged.dollarRateId;
  }
  if (merged.isOutOfStock !== undefined) {
    patch.isOutOfStock = merged.isOutOfStock;
  }
  return patch;
}

function patchesEqual(a: PriceSheetPatch, b: PriceSheetPatch): boolean {
  for (const key of PATCH_KEYS) {
    const inA = key in a && a[key] !== undefined;
    const inB = key in b && b[key] !== undefined;
    if (inA !== inB) return false;
    if (inA && a[key] !== b[key]) return false;
  }
  return true;
}

function basesEqual(
  a: PriceBase | undefined,
  b: PriceBase | undefined,
): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  return (
    a.name === b.name &&
    a.price === b.price &&
    a.priceInTmt === b.priceInTmt &&
    a.displayPriceTmt === b.displayPriceTmt &&
    a.salePriceTmt === b.salePriceTmt &&
    a.categoryId === b.categoryId &&
    a.dollarRateId === b.dollarRateId &&
    a.isOutOfStock === b.isOutOfStock
  );
}

function editsEqual(
  a: SheetEdit | undefined,
  b: SheetEdit | undefined,
): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  return (
    a.id === b.id &&
    a.source === b.source &&
    a.rate === b.rate &&
    Boolean(a.queued) === Boolean(b.queued) &&
    a.notice === b.notice &&
    basesEqual(a.base, b.base) &&
    basesEqual(a.theirs, b.theirs) &&
    patchesEqual(a.patch, b.patch)
  );
}

function effectiveRateIdOf(
  price: Pick<SheetPrice, 'dollarRateId'>,
  patch?: PriceSheetPatch,
): number | null {
  if (
    patch != null &&
    'dollarRateId' in patch &&
    patch.dollarRateId !== undefined
  ) {
    return patch.dollarRateId;
  }
  return price.dollarRateId ?? null;
}

function hasMoneyFields(patch: PriceSheetPatch): boolean {
  return (
    patch.price !== undefined ||
    patch.priceInTmt !== undefined ||
    patch.displayPriceTmt !== undefined ||
    patch.dollarRateId !== undefined
  );
}

function nonMoneyPart(patch: PriceSheetPatch): PriceSheetPatch {
  const rest: PriceSheetPatch = {};
  if (patch.name !== undefined) rest.name = patch.name;
  if ('salePriceTmt' in patch && patch.salePriceTmt !== undefined) {
    rest.salePriceTmt = patch.salePriceTmt;
  }
  if ('categoryId' in patch && patch.categoryId !== undefined) {
    rest.categoryId = patch.categoryId;
  }
  if (patch.isOutOfStock !== undefined) rest.isOutOfStock = patch.isOutOfStock;
  return rest;
}

function pruneMatchingFields(
  saved: SheetPrice,
  patch: PriceSheetPatch,
): PriceSheetPatch | null {
  const next: PriceSheetPatch = { ...patch };
  if (next.name !== undefined && next.name === saved.name) {
    delete next.name;
  }
  if (next.price !== undefined && sameNumberStr(next.price, saved.price)) {
    delete next.price;
  }
  if (
    next.price === undefined &&
    next.priceInTmt !== undefined &&
    sameNumberStr(next.priceInTmt, saved.priceInTmt)
  ) {
    delete next.priceInTmt;
  }
  if ('displayPriceTmt' in next && next.displayPriceTmt !== undefined) {
    if (next.displayPriceTmt === null) {
      if (saved.displayPriceTmt == null) {
        delete next.displayPriceTmt;
      }
    } else if (
      next.price === undefined &&
      sameNullableNumberStr(
        next.displayPriceTmt,
        saved.displayPriceTmt ?? regularPriceOf(saved),
      )
    ) {
      delete next.displayPriceTmt;
    }
  }
  if (
    'salePriceTmt' in next &&
    next.salePriceTmt !== undefined &&
    sameNullableNumberStr(next.salePriceTmt, saved.salePriceTmt ?? null)
  ) {
    delete next.salePriceTmt;
  }
  if (
    'categoryId' in next &&
    next.categoryId !== undefined &&
    (next.categoryId ?? null) === (saved.categoryId ?? null)
  ) {
    delete next.categoryId;
  }
  if (
    'dollarRateId' in next &&
    next.dollarRateId !== undefined &&
    (next.dollarRateId ?? null) === (saved.dollarRateId ?? null)
  ) {
    delete next.dollarRateId;
  }
  if (
    next.isOutOfStock !== undefined &&
    next.isOutOfStock === (saved.outOfStockAt != null)
  ) {
    delete next.isOutOfStock;
  }
  return Object.keys(next).length > 0 ? next : null;
}

function isBigChange(from: string, to: string): boolean {
  const before = Number(from);
  const after = Number(to);
  if (!Number.isFinite(before) || before <= 0 || !Number.isFinite(after)) {
    return false;
  }
  // toFixed absorbs float noise so an exact 30% move is not flagged.
  return (
    parseFloat((Math.abs(after - before) / before).toFixed(6)) >
    BIG_CHANGE_RATIO
  );
}

export function applyPatch(price: SheetPrice, edit?: SheetEdit): SheetPrice {
  if (edit == null) return price;
  const { patch } = edit;
  if (Object.keys(patch).length === 0) return price;
  const next: SheetPrice = { ...price };
  if (patch.name !== undefined) next.name = patch.name;
  if (patch.price !== undefined) next.price = patch.price;
  if (patch.priceInTmt !== undefined) next.priceInTmt = patch.priceInTmt;
  if ('displayPriceTmt' in patch && patch.displayPriceTmt !== undefined) {
    next.displayPriceTmt = patch.displayPriceTmt;
  }
  if ('salePriceTmt' in patch && patch.salePriceTmt !== undefined) {
    next.salePriceTmt = patch.salePriceTmt;
  }
  if ('categoryId' in patch && patch.categoryId !== undefined) {
    next.categoryId = patch.categoryId;
  }
  if ('dollarRateId' in patch && patch.dollarRateId !== undefined) {
    next.dollarRateId = patch.dollarRateId;
  }
  if (patch.isOutOfStock !== undefined) {
    next.outOfStockAt = patch.isOutOfStock
      ? price.outOfStockAt ?? new Date()
      : null;
  }
  return next;
}

function buildEdit(
  price: SheetPrice,
  edit: SheetEdit | undefined,
  merged: PriceEdit | null,
  source: 'usd' | 'tmt' | undefined,
  rate: number | undefined,
  field: CellChange['field'],
): SheetEdit | null {
  if (merged == null) return null;

  const patch = extractPatch(merged);
  if (Object.keys(patch).length === 0) return null;

  // Drop source once the dollar edit it described is gone.
  const nextSource = patch.price === undefined ? undefined : source;
  // Drop rate once no derived money figure remains in the patch.
  const nextRate =
    patch.price === undefined &&
    patch.priceInTmt === undefined &&
    patch.displayPriceTmt === undefined
      ? undefined
      : rate;

  const nextEdit: SheetEdit = {
    id: price.id,
    base: edit != null ? edit.base : baseOf(price),
    patch,
  };
  if (nextSource !== undefined) nextEdit.source = nextSource;
  if (nextRate !== undefined) nextEdit.rate = nextRate;
  if (edit?.notice === 'conflict') {
    nextEdit.notice = 'conflict';
    if (edit.theirs !== undefined) nextEdit.theirs = edit.theirs;
  } else if (
    edit?.notice === 'choiceGone' &&
    field !== 'rate' &&
    field !== 'category'
  ) {
    nextEdit.notice = 'choiceGone';
  }
  return nextEdit;
}

export function changeCell(
  price: SheetPrice,
  edit: SheetEdit | undefined,
  change: CellChange,
  rates: SheetRate[],
): { edit: SheetEdit | null } | { error: 'invalid' | 'noRate' } {
  const pending = edit?.patch;
  const { field, value } = change;

  let patchDelta: PriceEdit;
  let moneyReverted = false;
  let nextSource: 'usd' | 'tmt' | undefined = edit?.source;
  let nextRate: number | undefined = edit?.rate;
  let rederiveForPendingRate = false;
  let usdForRederive = 0;
  let rateForRederive = 0;

  switch (field) {
    case 'name': {
      if (typeof value !== 'string' || value.trim() === '') {
        return { error: 'invalid' };
      }
      patchDelta = { name: value };
      break;
    }

    case 'usd': {
      if (!isValidAmount(value)) return { error: 'invalid' };
      const rateId = effectiveRateIdOf(price, pending);
      const rate = rateForPrice({ dollarRateId: rateId }, rates)?.rate ?? 0;
      if (!(rate > 0)) return { error: 'noRate' };
      const str = String(value);
      patchDelta = { price: str, ...pricesFromUsd(value, rate) };
      moneyReverted = isMoneyRevert(price, PRICE_DOLLAR_IDX, str);
      if (moneyReverted && pending != null && 'dollarRateId' in pending) {
        rederiveForPendingRate = true;
        usdForRederive = value;
        rateForRederive = rate;
      }
      nextSource = 'usd';
      nextRate = rate;
      break;
    }

    case 'tmt': {
      if (!isValidAmount(value)) return { error: 'invalid' };
      const rateId = effectiveRateIdOf(price, pending);
      const rate = rateForPrice({ dollarRateId: rateId }, rates)?.rate ?? 0;
      if (!(rate > 0)) return { error: 'noRate' };
      const derivedUsd = parsePrice((value / rate).toString());
      const derivedUsdStr = derivedUsd.toString();
      if (!(derivedUsd > 0) || !isPlainPositiveDecimal(derivedUsdStr)) {
        return { error: 'invalid' };
      }
      const str = String(value);
      patchDelta = {
        priceInTmt: str,
        displayPriceTmt: roundToDisplayTmt(value).toString(),
        price: derivedUsdStr,
      };
      const hasPendingRate = pending != null && 'dollarRateId' in pending;
      moneyReverted =
        !hasPendingRate && isMoneyRevert(price, PRICE_MANAT_IDX, str);
      nextSource = 'tmt';
      nextRate = undefined;
      break;
    }

    case 'display': {
      if (!isValidAmount(value)) return { error: 'invalid' };
      patchDelta = { displayPriceTmt: String(value) };
      // Pinning the display price makes the edit no longer USD-driven, while
      // keeping edit.rate so priceInTmt can still reprice with the rate.
      nextSource = undefined;
      break;
    }

    case 'sale': {
      if (value === null) {
        patchDelta = { salePriceTmt: null };
      } else if (isValidAmount(value)) {
        patchDelta = { salePriceTmt: String(value) };
      } else {
        return { error: 'invalid' };
      }
      break;
    }

    case 'rate': {
      let dollarRateId: number | null;
      if (value === null) {
        dollarRateId = null;
      } else if (typeof value === 'number' && Number.isFinite(value)) {
        dollarRateId = value;
      } else {
        return { error: 'invalid' };
      }
      const target =
        dollarRateId == null
          ? findDefaultRate(rates)
          : rates.find((r) => r.id === dollarRateId) ?? null;
      const newRate = target?.rate ?? 0;
      if (!(newRate > 0)) return { error: 'noRate' };

      patchDelta = { dollarRateId };
      const dollars = parseFloat(pending?.price ?? price.price ?? '');
      if (Number.isFinite(dollars)) {
        // Mirror handleRateChange: keep a display pinned in this session unless
        // an earlier rate change derived it.
        const pendingRate =
          pending != null && 'dollarRateId' in pending
            ? rateForPrice(
                { dollarRateId: pending.dollarRateId ?? null },
                rates,
              )?.rate ?? 0
            : 0;
        const derivedByRate =
          pendingRate > 0 &&
          Number(pending?.displayPriceTmt) ===
            Number(pricesFromUsd(dollars, pendingRate).displayPriceTmt);
        const pinnedDisplay =
          pending?.price == null && !derivedByRate
            ? pending?.displayPriceTmt
            : undefined;
        const backToSaved =
          pending?.price == null &&
          dollarRateId === (price.dollarRateId ?? null);
        const derived = backToSaved
          ? {
              priceInTmt: price.priceInTmt,
              displayPriceTmt: regularPriceOf(price),
            }
          : pricesFromUsd(dollars, newRate);
        patchDelta.priceInTmt = derived.priceInTmt;
        patchDelta.displayPriceTmt = pinnedDisplay ?? derived.displayPriceTmt;
        nextRate = backToSaved ? undefined : newRate;
      } else {
        nextRate = undefined;
      }
      break;
    }

    case 'category': {
      let categoryId: string | null;
      if (value === null) {
        categoryId = null;
      } else if (typeof value === 'string') {
        categoryId = value === '' ? null : value;
      } else {
        return { error: 'invalid' };
      }
      patchDelta = { categoryId };
      break;
    }

    case 'outOfStock': {
      if (typeof value !== 'boolean') return { error: 'invalid' };
      patchDelta = { isOutOfStock: value };
      break;
    }

    default:
      return { error: 'invalid' };
  }

  let merged = mergePriceEdit(price, pending, patchDelta, moneyReverted);
  if (merged != null && rederiveForPendingRate && 'dollarRateId' in merged) {
    merged = mergePriceEdit(
      price,
      merged,
      pricesFromUsd(usdForRederive, rateForRederive),
      false,
    );
  }
  return {
    edit: buildEdit(price, edit, merged, nextSource, nextRate, field),
  };
}

const MONEY_ORDER: Partial<Record<CellChange['field'], number>> = {
  rate: 0,
  usd: 1,
  tmt: 2,
  display: 3,
};

function orderRowChanges(rowChanges: CellChange[]): CellChange[] {
  const moneyIndices: number[] = [];
  for (let i = 0; i < rowChanges.length; i += 1) {
    if (MONEY_ORDER[rowChanges[i].field] !== undefined) {
      moneyIndices.push(i);
    }
  }
  if (moneyIndices.length <= 1) return rowChanges;

  const sorted = moneyIndices
    .map((idx, pos) => ({
      change: rowChanges[idx],
      rank: MONEY_ORDER[rowChanges[idx].field]!,
      pos,
    }))
    .sort((a, b) => a.rank - b.rank || a.pos - b.pos);

  let changed = false;
  for (let i = 0; i < moneyIndices.length; i += 1) {
    if (sorted[i].change !== rowChanges[moneyIndices[i]]) {
      changed = true;
      break;
    }
  }
  if (!changed) return rowChanges;

  const ordered = [...rowChanges];
  for (let i = 0; i < moneyIndices.length; i += 1) {
    ordered[moneyIndices[i]] = sorted[i].change;
  }
  return ordered;
}

export function applyChanges(
  edits: SheetEdits,
  pricesById: Map<string, SheetPrice>,
  changes: CellChange[],
  rates: SheetRate[],
): { edits: SheetEdits; failed: CellChange[]; step: HistoryStep | null } {
  if (changes.length === 0) {
    return { edits, failed: [], step: null };
  }

  const grouped = new Map<string, CellChange[]>();
  for (const change of changes) {
    const list = grouped.get(change.id);
    if (list == null) grouped.set(change.id, [change]);
    else list.push(change);
  }

  const failed: CellChange[] = [];
  const before: Record<string, SheetEdit | undefined> = {};
  const after: Record<string, SheetEdit | undefined> = {};
  let nextEdits: SheetEdits | null = null;

  for (const [id, rawRowChanges] of grouped.entries()) {
    const price = pricesById.get(id);
    if (price == null) {
      failed.push(...rawRowChanges);
      continue;
    }

    const initialEdit = edits[id];
    let currentEdit = initialEdit;
    let lastUsd: { usd: number; rate: number; derivedTmt: number } | null =
      null;

    for (const change of orderRowChanges(rawRowChanges)) {
      if (
        change.field === 'tmt' &&
        lastUsd !== null &&
        typeof change.value === 'number' &&
        change.value === lastUsd.derivedTmt
      ) {
        if (
          sameNumberStr(
            applyPatch(price, currentEdit).priceInTmt,
            String(change.value),
          )
        ) {
          continue;
        }
        // Pasted USD reverted to saved USD, so merge the rate-derived manat
        // directly instead of recalculating USD from the rounded manat.
        const merged = mergePriceEdit(
          price,
          currentEdit?.patch,
          pricesFromUsd(lastUsd.usd, lastUsd.rate),
          false,
        );
        currentEdit =
          buildEdit(
            price,
            currentEdit,
            merged,
            currentEdit?.source,
            lastUsd.rate,
            'tmt',
          ) ?? undefined;
        lastUsd = null;
        continue;
      }

      const result = changeCell(price, currentEdit, change, rates);
      if ('error' in result) {
        failed.push(change);
        continue;
      }

      currentEdit = result.edit ?? undefined;
      if (change.field === 'usd' && typeof change.value === 'number') {
        const effRateId = effectiveRateIdOf(price, currentEdit?.patch);
        const effRate =
          rateForPrice({ dollarRateId: effRateId }, rates)?.rate ?? 0;
        lastUsd =
          effRate > 0
            ? {
                usd: change.value,
                rate: effRate,
                derivedTmt: tmtFromUsd(change.value, effRate),
              }
            : null;
      } else if (change.field === 'tmt' || change.field === 'rate') {
        lastUsd = null;
      }
    }

    if (!editsEqual(initialEdit, currentEdit)) {
      if (nextEdits == null) nextEdits = { ...edits };
      if (currentEdit === undefined) delete nextEdits[id];
      else nextEdits[id] = currentEdit;
      before[id] = initialEdit;
      after[id] = currentEdit;
    }
  }

  if (nextEdits == null) {
    return { edits, failed, step: null };
  }
  return { edits: nextEdits, failed, step: { before, after } };
}

export function emptyHistory(): History {
  return { past: [], future: [] };
}

export function pushStep(history: History, step: HistoryStep): History {
  const past = [...history.past, step];
  return {
    past:
      past.length > HISTORY_CAP ? past.slice(past.length - HISTORY_CAP) : past,
    future: [],
  };
}

export function undo(
  history: History,
  edits: SheetEdits,
): { history: History; edits: SheetEdits } | null {
  if (history.past.length === 0) return null;
  const step = history.past[history.past.length - 1];
  const nextEdits: SheetEdits = { ...edits };
  for (const [id, prev] of Object.entries(step.before)) {
    if (prev === undefined) delete nextEdits[id];
    else nextEdits[id] = prev;
  }
  return {
    history: {
      past: history.past.slice(0, -1),
      future: [step, ...history.future],
    },
    edits: nextEdits,
  };
}

export function redo(
  history: History,
  edits: SheetEdits,
): { history: History; edits: SheetEdits } | null {
  if (history.future.length === 0) return null;
  const [step, ...future] = history.future;
  const nextEdits: SheetEdits = { ...edits };
  for (const [id, next] of Object.entries(step.after)) {
    if (next === undefined) delete nextEdits[id];
    else nextEdits[id] = next;
  }
  return {
    history: {
      past: [...history.past, step],
      future,
    },
    edits: nextEdits,
  };
}

function stepTouchesAny(step: HistoryStep, idSet: Set<string>): boolean {
  for (const id of Object.keys(step.before)) {
    if (idSet.has(id)) return true;
  }
  for (const id of Object.keys(step.after)) {
    if (idSet.has(id)) return true;
  }
  return false;
}

export function forgetIds(history: History, ids: Iterable<string>): History {
  const idSet = ids instanceof Set ? ids : new Set(ids);
  if (idSet.size === 0) return history;
  const past = history.past.filter((step) => !stepTouchesAny(step, idSet));
  const future = history.future.filter((step) => !stepTouchesAny(step, idSet));
  if (
    past.length === history.past.length &&
    future.length === history.future.length
  ) {
    return history;
  }
  return { past, future };
}

function mergeWithRestoredBase(
  currentPatch: PriceSheetPatch | undefined,
  sentEdit: SheetEdit,
): { patch: PriceSheetPatch; restoredMoney: boolean } {
  const merged: PriceSheetPatch =
    currentPatch != null ? { ...currentPatch } : {};
  const { patch: sentPatch, base: sentBase } = sentEdit;
  let restoredMoney = false;

  if (sentPatch.name !== undefined && merged.name === undefined) {
    merged.name = sentBase.name;
  }
  if (
    sentPatch.price !== undefined &&
    merged.price === undefined &&
    isPlainPositiveDecimal(sentBase.price)
  ) {
    merged.price = sentBase.price;
    restoredMoney = true;
  }
  if (
    sentPatch.priceInTmt !== undefined &&
    merged.priceInTmt === undefined &&
    isPlainPositiveDecimal(sentBase.priceInTmt)
  ) {
    merged.priceInTmt = sentBase.priceInTmt;
    restoredMoney = true;
  }
  if (
    'displayPriceTmt' in sentPatch &&
    sentPatch.displayPriceTmt !== undefined &&
    (!('displayPriceTmt' in merged) || merged.displayPriceTmt === undefined) &&
    (sentBase.displayPriceTmt === null ||
      isPlainPositiveDecimal(sentBase.displayPriceTmt))
  ) {
    merged.displayPriceTmt = sentBase.displayPriceTmt;
    restoredMoney = true;
  }
  if (
    'salePriceTmt' in sentPatch &&
    sentPatch.salePriceTmt !== undefined &&
    (!('salePriceTmt' in merged) || merged.salePriceTmt === undefined) &&
    (sentBase.salePriceTmt === null ||
      isPlainPositiveDecimal(sentBase.salePriceTmt))
  ) {
    merged.salePriceTmt = sentBase.salePriceTmt;
  }
  if (
    'categoryId' in sentPatch &&
    sentPatch.categoryId !== undefined &&
    (!('categoryId' in merged) || merged.categoryId === undefined)
  ) {
    merged.categoryId = sentBase.categoryId;
  }
  if (
    'dollarRateId' in sentPatch &&
    sentPatch.dollarRateId !== undefined &&
    (!('dollarRateId' in merged) || merged.dollarRateId === undefined)
  ) {
    merged.dollarRateId = sentBase.dollarRateId;
    restoredMoney = true;
  }
  if (
    sentPatch.isOutOfStock !== undefined &&
    merged.isOutOfStock === undefined
  ) {
    merged.isOutOfStock = sentBase.isOutOfStock;
  }

  return { patch: merged, restoredMoney };
}

export function settleSaved(
  edits: SheetEdits,
  sent: SheetEdits,
  savedRows: SheetPrice[],
): SheetEdits {
  let nextEdits: SheetEdits | null = null;
  for (const savedRow of savedRows) {
    const id = savedRow.id;
    const current = edits[id];
    const sentEdit = sent[id];
    if (current == null && sentEdit == null) continue;

    if (
      current != null &&
      sentEdit != null &&
      patchesEqual(current.patch, sentEdit.patch)
    ) {
      if (nextEdits == null) nextEdits = { ...edits };
      delete nextEdits[id];
      continue;
    }

    const restored =
      sentEdit != null
        ? mergeWithRestoredBase(current?.patch, sentEdit)
        : { patch: current!.patch, restoredMoney: false };
    const remaining = pruneMatchingFields(savedRow, restored.patch);

    if (remaining == null) {
      if (current != null) {
        if (nextEdits == null) nextEdits = { ...edits };
        delete nextEdits[id];
      }
      continue;
    }

    const updated: SheetEdit = {
      id,
      base: baseOf(savedRow),
      patch: remaining,
    };
    if (
      !restored.restoredMoney &&
      current?.source !== undefined &&
      remaining.price !== undefined
    ) {
      updated.source = current.source;
    }
    if (
      !restored.restoredMoney &&
      current?.rate !== undefined &&
      (remaining.price !== undefined ||
        remaining.priceInTmt !== undefined ||
        remaining.displayPriceTmt !== undefined)
    ) {
      updated.rate = current.rate;
    }
    if (nextEdits == null) nextEdits = { ...edits };
    nextEdits[id] = updated;
  }
  return nextEdits ?? edits;
}

export function markResults(
  edits: SheetEdits,
  results: MarkResultsInput,
): SheetEdits {
  let nextEdits: SheetEdits | null = null;
  const ensureCopy = (): SheetEdits => {
    if (nextEdits == null) nextEdits = { ...edits };
    return nextEdits;
  };
  const copyMeta = (target: SheetEdit, source: SheetEdit) => {
    if (source.source !== undefined) target.source = source.source;
    if (source.rate !== undefined) target.rate = source.rate;
  };

  for (const row of results.conflicts) {
    const current = edits[row.id];
    if (current == null) continue;
    const updated: SheetEdit = {
      id: current.id,
      base: current.base,
      patch: current.patch,
      notice: 'conflict',
      theirs: baseOf(row),
    };
    copyMeta(updated, current);
    ensureCopy()[row.id] = updated;
  }

  for (const id of results.missing) {
    const current = edits[id];
    if (current == null) continue;
    const updated: SheetEdit = {
      id: current.id,
      base: current.base,
      patch: current.patch,
      notice: 'missing',
    };
    copyMeta(updated, current);
    ensureCopy()[id] = updated;
  }

  for (const id of results.saleInvalid) {
    const current = edits[id];
    if (current == null) continue;
    const updated: SheetEdit = {
      id: current.id,
      base: current.base,
      patch: current.patch,
      notice: 'saleInvalid',
    };
    copyMeta(updated, current);
    ensureCopy()[id] = updated;
  }

  for (const id of results.choiceGone ?? []) {
    const current = edits[id];
    if (current == null) continue;
    const updated: SheetEdit = {
      id: current.id,
      base: current.base,
      patch: current.patch,
      notice: 'choiceGone',
    };
    copyMeta(updated, current);
    ensureCopy()[id] = updated;
  }

  return nextEdits ?? edits;
}

function refreshUntouchedBase(
  base: PriceBase,
  freshBase: PriceBase,
  patch: PriceSheetPatch,
): PriceBase {
  const moneyTouched = hasMoneyFields(patch);
  return {
    name: patch.name !== undefined ? base.name : freshBase.name,
    price: moneyTouched ? base.price : freshBase.price,
    priceInTmt: moneyTouched ? base.priceInTmt : freshBase.priceInTmt,
    displayPriceTmt: moneyTouched
      ? base.displayPriceTmt
      : freshBase.displayPriceTmt,
    dollarRateId: moneyTouched ? base.dollarRateId : freshBase.dollarRateId,
    salePriceTmt:
      'salePriceTmt' in patch && patch.salePriceTmt !== undefined
        ? base.salePriceTmt
        : freshBase.salePriceTmt,
    categoryId:
      'categoryId' in patch && patch.categoryId !== undefined
        ? base.categoryId
        : freshBase.categoryId,
    isOutOfStock:
      patch.isOutOfStock !== undefined
        ? base.isOutOfStock
        : freshBase.isOutOfStock,
  };
}

function repriceManat(
  edit: SheetEdit,
  usd: number,
  nextRate: number,
): { priceInTmt: string; displayPriceTmt: string } {
  const derived = pricesFromUsd(usd, nextRate);
  if (edit.rate === undefined) return derived;
  // Check pinning against the USD the edit was originally derived from so
  // keepMine on a rate-only edit whose server USD moved still re-derives.
  const editUsd = parseFloat(edit.patch.price ?? edit.base.price ?? '');
  const checkUsd = Number.isFinite(editUsd) && editUsd > 0 ? editUsd : usd;
  const shown = edit.patch.displayPriceTmt ?? regularPriceOf(edit.base);
  if (
    isPlainPositiveDecimal(shown.trim()) &&
    !sameNumberStr(shown, pricesFromUsd(checkUsd, edit.rate).displayPriceTmt)
  ) {
    return { priceInTmt: derived.priceInTmt, displayPriceTmt: shown };
  }
  return derived;
}

function rebaseOne(
  edit: SheetEdit,
  fresh: SheetPrice | undefined,
  rates: SheetRate[],
): SheetEdit | null {
  if (fresh == null) {
    const missingEdit: SheetEdit = {
      id: edit.id,
      base: edit.base,
      patch: edit.patch,
      notice: 'missing',
    };
    if (edit.source !== undefined) missingEdit.source = edit.source;
    if (edit.rate !== undefined) missingEdit.rate = edit.rate;
    return missingEdit;
  }

  const freshBase = baseOf(fresh);
  if (isApplied(freshBase, edit.patch)) {
    return null;
  }

  if (
    typeof edit.patch.dollarRateId === 'number' &&
    !rates.some((r) => r.id === edit.patch.dollarRateId)
  ) {
    const gone: SheetEdit = {
      id: edit.id,
      base: edit.base,
      patch: edit.patch,
      notice: 'choiceGone',
    };
    if (edit.source !== undefined) gone.source = edit.source;
    if (edit.rate !== undefined) gone.rate = edit.rate;
    return gone;
  }

  const defaultRateId = findDefaultRate(rates)?.id ?? null;
  const effRateId = effectiveRateIdOf(fresh, edit.patch);
  const currentRate =
    rateForPrice({ dollarRateId: effRateId }, rates)?.rate ?? 0;
  const rateMoved =
    edit.rate !== undefined && currentRate > 0 && currentRate !== edit.rate;

  if (!hasConflict(edit.base, freshBase, edit.patch, defaultRateId)) {
    const refreshedBase = refreshUntouchedBase(
      edit.base,
      freshBase,
      edit.patch,
    );
    if (rateMoved) {
      const usd = parseFloat(edit.patch.price ?? fresh.price ?? '');
      if (Number.isFinite(usd) && usd > 0) {
        const repriced: SheetEdit = {
          id: edit.id,
          base: refreshedBase,
          patch: {
            ...edit.patch,
            ...repriceManat(edit, usd, currentRate),
          },
          rate: currentRate,
          notice: 'repriced',
        };
        if (edit.source !== undefined) repriced.source = edit.source;
        return repriced;
      }
    }

    const kept: SheetEdit = {
      id: edit.id,
      base: refreshedBase,
      patch: edit.patch,
    };
    if (edit.source !== undefined) kept.source = edit.source;
    if (edit.rate !== undefined) kept.rate = edit.rate;
    if (edit.queued) kept.queued = true;
    if (
      edit.notice !== undefined &&
      edit.notice !== 'conflict' &&
      edit.notice !== 'missing'
    ) {
      kept.notice = edit.notice;
    }
    return kept;
  }

  const noNonMoneyConflict = !hasConflict(
    edit.base,
    freshBase,
    nonMoneyPart(edit.patch),
    defaultRateId,
  );
  const baseUsdAndRateSame =
    sameNumberStr(freshBase.price, edit.base.price) &&
    (freshBase.dollarRateId ?? defaultRateId) ===
      (edit.base.dollarRateId ?? defaultRateId);
  const serverManatMoved = !sameNumberStr(
    freshBase.priceInTmt,
    edit.base.priceInTmt,
  );

  // Reprice when the conflict is purely from a dollar-rate move and the edit's
  // manat/shown figures were rate-derived (either tracked by `rate`, or legacy
  // USD-driven edits without `rate`).
  const canAutoReprice =
    noNonMoneyConflict &&
    baseUsdAndRateSame &&
    (edit.rate !== undefined
      ? rateMoved || serverManatMoved
      : serverManatMoved &&
        edit.source === 'usd' &&
        edit.patch.price !== undefined);

  if (canAutoReprice && currentRate > 0) {
    const usd = parseFloat(edit.patch.price ?? fresh.price ?? '');
    if (Number.isFinite(usd) && usd > 0) {
      const repriced: SheetEdit = {
        id: edit.id,
        base: freshBase,
        patch: {
          ...edit.patch,
          ...repriceManat(edit, usd, currentRate),
        },
        rate: currentRate,
        notice: 'repriced',
      };
      if (edit.source !== undefined) repriced.source = edit.source;
      return repriced;
    }
  }

  const conflicted: SheetEdit = {
    id: edit.id,
    base: edit.base,
    patch: edit.patch,
    notice: 'conflict',
    theirs: freshBase,
  };
  if (edit.source !== undefined) conflicted.source = edit.source;
  if (edit.rate !== undefined) conflicted.rate = edit.rate;
  return conflicted;
}

export function rebase(
  edits: SheetEdits,
  freshById: Map<string, SheetPrice>,
  rates: SheetRate[],
): SheetEdits {
  const entries = Object.entries(edits);
  if (entries.length === 0) return edits;

  let changed = false;
  const nextEdits: SheetEdits = {};

  for (const [id, edit] of entries) {
    const candidate = rebaseOne(edit, freshById.get(id), rates);
    if (candidate == null) {
      changed = true;
      continue;
    }
    if (editsEqual(edit, candidate)) {
      nextEdits[id] = edit;
    } else {
      changed = true;
      nextEdits[id] = candidate;
    }
  }

  return changed ? nextEdits : edits;
}

export function keepMine(
  edit: SheetEdit,
  current: SheetPrice,
  rates: SheetRate[],
): SheetEdit | null {
  let patch: PriceSheetPatch = { ...edit.patch };
  let nextRate: number | undefined = edit.rate;
  const shouldRederive =
    (edit.source === 'usd' && patch.price !== undefined) ||
    edit.rate !== undefined;

  if (shouldRederive) {
    const usd = parseFloat(patch.price ?? current.price ?? '');
    const rateId = effectiveRateIdOf(current, patch);
    const rate = rateForPrice({ dollarRateId: rateId }, rates)?.rate ?? 0;
    if (Number.isFinite(usd) && usd > 0 && rate > 0) {
      patch = {
        ...patch,
        ...repriceManat(edit, usd, rate),
      };
      nextRate = rate;
    }
  }

  const pruned = pruneMatchingFields(current, patch);
  const currentBase = baseOf(current);
  if (pruned == null || isApplied(currentBase, pruned)) return null;

  const nextEdit: SheetEdit = {
    id: edit.id,
    base: currentBase,
    patch: pruned,
  };
  if (edit.source !== undefined && pruned.price !== undefined) {
    nextEdit.source = edit.source;
  }
  if (
    nextRate !== undefined &&
    (pruned.price !== undefined ||
      pruned.priceInTmt !== undefined ||
      pruned.displayPriceTmt !== undefined)
  ) {
    nextEdit.rate = nextRate;
  }
  return nextEdit;
}

export function reviewReasons(
  edits: SheetEdits,
  pricesById: Map<string, SheetPrice>,
): ReviewReason[] {
  const reasons: ReviewReason[] = [];
  for (const [id, edit] of Object.entries(edits)) {
    const price = pricesById.get(id);
    if (price == null) continue;
    const after = applyPatch(price, edit);
    const fromUsd = price.price;
    const toUsd = after.price;
    const fromTmt = price.priceInTmt;
    const toTmt = after.priceInTmt;
    const fromShown = regularPriceOf(price);
    const toShown = regularPriceOf(after);
    const fromSale = salePriceOf(price);
    const toSale = salePriceOf(after);

    const bigSale =
      edit.patch.salePriceTmt != null &&
      toSale != null &&
      isBigChange(fromSale ?? toShown, toSale);
    const big =
      isBigChange(fromUsd, toUsd) ||
      isBigChange(fromTmt, toTmt) ||
      isBigChange(fromShown, toShown) ||
      bigSale;
    const clearedSale =
      'salePriceTmt' in edit.patch && edit.patch.salePriceTmt == null;
    const saleEnds = !clearedSale && fromSale != null && toSale == null;

    if (big || saleEnds) {
      reasons.push({
        id,
        big,
        saleEnds,
        fromTmt,
        toTmt,
        fromUsd,
        toUsd,
        fromShown,
        toShown,
        fromSale,
        toSale,
      });
    }
  }
  return reasons;
}

export function toRequest(edits: SheetEdit[]): SaveRequestItem[][] {
  if (edits.length === 0) return [];
  const chunks: SaveRequestItem[][] = [];
  for (let i = 0; i < edits.length; i += SHEET_SAVE_CHUNK) {
    chunks.push(
      edits.slice(i, i + SHEET_SAVE_CHUNK).map(({ id, base, patch, rate }) => {
        const item: SaveRequestItem = { id, base, patch };
        if (rate !== undefined) item.rate = rate;
        return item;
      }),
    );
  }
  return chunks;
}
