import { describe, expect, it } from 'vitest';

import { baseOf, hasConflict, SHEET_SAVE_CHUNK } from '@/lib/priceSheetSave';
import {
  applyChanges,
  applyPatch,
  changeCell,
  emptyHistory,
  forgetIds,
  keepMine,
  markResults,
  pushStep,
  rebase,
  redo,
  reviewReasons,
  settleSaved,
  toRequest,
  undo,
} from '@/pages/admin/prices/sheet/edits';
import type {
  CellChange,
  SheetEdit,
  SheetEdits,
  SheetPrice,
  SheetRate,
} from '@/pages/admin/prices/sheet/types';

const RATES: SheetRate[] = [
  { id: 1, name: 'Default', rate: 20, isDefault: true },
  { id: 2, name: 'Bazar', rate: 25, isDefault: false },
  { id: 3, name: 'Fractional', rate: 19.6, isDefault: false },
];

const NOW = new Date('2026-01-01T00:00:00.000Z');

function makePrice(overrides: Partial<SheetPrice> = {}): SheetPrice {
  return {
    id: 'p1',
    name: 'iPhone 15',
    price: '10',
    priceInTmt: '200',
    displayPriceTmt: '200',
    salePriceTmt: null,
    categoryId: 'cat-1',
    productId: 'prod-1',
    dollarRateId: 1,
    outOfStockAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    priceCheckedAt: NOW,
    product: { id: 'prod-1', name: 'iPhone 15' },
    ...overrides,
  };
}

function makeMap(prices: SheetPrice[]): Map<string, SheetPrice> {
  return new Map(prices.map((p) => [p.id, p]));
}

describe('applyPatch', () => {
  it('returns the original row reference when there is no edit', () => {
    const row = makePrice();
    expect(applyPatch(row)).toBe(row);
    expect(applyPatch(row, undefined)).toBe(row);
  });

  it('overlays patched fields without mutating the original row', () => {
    const row = makePrice({ salePriceTmt: '180' });
    const edit: SheetEdit = {
      id: row.id,
      base: baseOf(row),
      patch: {
        name: 'iPhone 15 Pro',
        price: '12',
        priceInTmt: '240',
        displayPriceTmt: '250',
        salePriceTmt: null,
        categoryId: null,
        dollarRateId: 2,
        isOutOfStock: true,
      },
    };
    const next = applyPatch(row, edit);
    expect(next).not.toBe(row);
    expect(row.name).toBe('iPhone 15');
    expect(row.outOfStockAt).toBeNull();
    expect(next.name).toBe('iPhone 15 Pro');
    expect(next.price).toBe('12');
    expect(next.priceInTmt).toBe('240');
    expect(next.displayPriceTmt).toBe('250');
    expect(next.salePriceTmt).toBeNull();
    expect(next.categoryId).toBeNull();
    expect(next.dollarRateId).toBe(2);
    expect(next.outOfStockAt).toBeInstanceOf(Date);
    expect(next.product).toEqual(row.product);
  });

  it('preserves existing outOfStockAt when still out of stock and clears it when back in stock', () => {
    const oos = makePrice({ outOfStockAt: NOW });
    const stillOos = applyPatch(oos, {
      id: oos.id,
      base: baseOf(oos),
      patch: { isOutOfStock: true },
    });
    expect(stillOos.outOfStockAt).toBe(NOW);

    const backInStock = applyPatch(oos, {
      id: oos.id,
      base: baseOf(oos),
      patch: { isOutOfStock: false },
    });
    expect(backInStock.outOfStockAt).toBeNull();
  });
});

describe('changeCell', () => {
  it('converts USD at the row rate and sets source to usd and rate', () => {
    const row = makePrice({
      dollarRateId: 3,
      price: '10',
      priceInTmt: '196',
      displayPriceTmt: '200',
    });
    const res = changeCell(
      row,
      undefined,
      { id: row.id, field: 'usd', value: 10.5 },
      RATES,
    );
    expect('edit' in res && res.edit).toEqual({
      id: 'p1',
      base: baseOf(row),
      patch: {
        price: '10.5',
        priceInTmt: '206',
        displayPriceTmt: '210',
      },
      source: 'usd',
      rate: 19.6,
    });
  });

  it('tracks edit.rate for USD and rate edits, keeps it on display, and clears it on tmt', () => {
    const row = makePrice({ dollarRateId: 1 });
    const rRate = changeCell(
      row,
      undefined,
      { id: row.id, field: 'rate', value: 2 },
      RATES,
    );
    const eRate = 'edit' in rRate ? rRate.edit! : undefined;
    expect(eRate?.rate).toBe(25);

    const rTmt = changeCell(
      row,
      eRate,
      { id: row.id, field: 'tmt', value: 260 },
      RATES,
    );
    const eTmt = 'edit' in rTmt ? rTmt.edit! : undefined;
    expect(eTmt?.rate).toBeUndefined();

    const rUsd = changeCell(
      row,
      eTmt,
      { id: row.id, field: 'usd', value: 12 },
      RATES,
    );
    const eUsd = 'edit' in rUsd ? rUsd.edit! : undefined;
    expect(eUsd?.rate).toBe(25);

    const rDisplay = changeCell(
      row,
      eUsd,
      { id: row.id, field: 'display', value: 315 },
      RATES,
    );
    const eDisplay = 'edit' in rDisplay ? rDisplay.edit! : undefined;
    expect(eDisplay?.rate).toBe(25);
    expect(eDisplay?.source).toBeUndefined();
  });

  it('converts USD and TMT at the pending rate when a rate edit is active', () => {
    const row = makePrice({ dollarRateId: 1 });
    const step1 = changeCell(
      row,
      undefined,
      { id: row.id, field: 'rate', value: 2 },
      RATES,
    );
    expect('edit' in step1).toBe(true);
    const rateEdit = ('edit' in step1 && step1.edit) || undefined;
    expect(rateEdit?.patch).toEqual({
      dollarRateId: 2,
      priceInTmt: '250',
      displayPriceTmt: '250',
    });

    const step2 = changeCell(
      row,
      rateEdit,
      { id: row.id, field: 'usd', value: 12 },
      RATES,
    );
    expect('edit' in step2 && step2.edit?.patch).toEqual({
      dollarRateId: 2,
      price: '12',
      priceInTmt: '300',
      displayPriceTmt: '300',
    });
    expect('edit' in step2 && step2.edit?.source).toBe('usd');

    // Typing back saved USD keeps the pending rate and re-derives manat for rate 2.
    const step3 = changeCell(
      row,
      ('edit' in step2 && step2.edit) || undefined,
      { id: row.id, field: 'usd', value: 10 },
      RATES,
    );
    expect('edit' in step3 && step3.edit?.patch).toEqual({
      dollarRateId: 2,
      priceInTmt: '250',
      displayPriceTmt: '250',
    });
    expect('edit' in step3 && step3.edit?.source).toBeUndefined();

    // Typing TMT equal to old saved TMT (200) at rate 2 (25) is $8, not a revert.
    const step4 = changeCell(
      row,
      rateEdit,
      { id: row.id, field: 'tmt', value: 200 },
      RATES,
    );
    expect('edit' in step4 && step4.edit?.patch).toEqual({
      dollarRateId: 2,
      price: '8',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    expect('edit' in step4 && step4.edit?.source).toBe('tmt');
  });

  it('converts TMT to rounded display and USD with source tmt', () => {
    const row = makePrice({ dollarRateId: 1 });
    const res = changeCell(
      row,
      undefined,
      { id: row.id, field: 'tmt', value: 213 },
      RATES,
    );
    expect('edit' in res && res.edit).toEqual({
      id: 'p1',
      base: baseOf(row),
      patch: {
        priceInTmt: '213',
        displayPriceTmt: '220',
        price: '10.65',
      },
      source: 'tmt',
    });
  });

  it('edits display alone and clears usd source when display is pinned later', () => {
    const row = makePrice();
    const r1 = changeCell(
      row,
      undefined,
      { id: row.id, field: 'usd', value: 12 },
      RATES,
    );
    const e1 = 'edit' in r1 ? r1.edit! : undefined;
    expect(e1?.source).toBe('usd');

    const r2 = changeCell(
      row,
      e1,
      { id: row.id, field: 'display', value: 255 },
      RATES,
    );
    expect('edit' in r2 && r2.edit?.patch).toEqual({
      price: '12',
      priceInTmt: '240',
      displayPriceTmt: '255',
    });
    expect('edit' in r2 && r2.edit?.source).toBeUndefined();
  });

  it('keeps a display pinned in the session across rate changes', () => {
    const row = makePrice({ dollarRateId: 1 });
    const r1 = changeCell(
      row,
      undefined,
      { id: row.id, field: 'display', value: 215 },
      RATES,
    );
    const e1 = 'edit' in r1 ? r1.edit! : undefined;

    const r2 = changeCell(
      row,
      e1,
      { id: row.id, field: 'rate', value: 2 },
      RATES,
    );
    expect('edit' in r2 && r2.edit?.patch).toEqual({
      dollarRateId: 2,
      priceInTmt: '250',
      displayPriceTmt: '215',
    });

    // Without a pinned display, a second rate change re-derives display too.
    const r3 = changeCell(
      row,
      undefined,
      { id: row.id, field: 'rate', value: 2 },
      RATES,
    );
    const e3 = 'edit' in r3 ? r3.edit! : undefined;
    const altRates: SheetRate[] = [
      ...RATES,
      { id: 4, name: 'High', rate: 22, isDefault: false },
    ];
    const r4 = changeCell(
      row,
      e3,
      { id: row.id, field: 'rate', value: 4 },
      altRates,
    );
    expect('edit' in r4 && r4.edit?.patch).toEqual({
      dollarRateId: 4,
      priceInTmt: '220',
      displayPriceTmt: '220',
    });

    // When a rate's derived display matches the saved display (200), mergePriceEdit omits it.
    const r4SameDisplay = changeCell(
      row,
      e3,
      { id: row.id, field: 'rate', value: 3 },
      RATES,
    );
    expect('edit' in r4SameDisplay && r4SameDisplay.edit?.patch).toEqual({
      dollarRateId: 3,
      priceInTmt: '196',
    });

    // Switching back to the saved rate removes the edit completely.
    const r5 = changeCell(
      row,
      e3,
      { id: row.id, field: 'rate', value: 1 },
      RATES,
    );
    expect('edit' in r5 && r5.edit).toBeNull();
  });

  it('uses the default rate when a pending rate change clears dollarRateId to null', () => {
    const row = makePrice({
      dollarRateId: 2,
      price: '10',
      priceInTmt: '250',
      displayPriceTmt: '250',
    });
    const r1 = changeCell(
      row,
      undefined,
      { id: row.id, field: 'rate', value: null },
      RATES,
    );
    const e1 = 'edit' in r1 ? r1.edit! : undefined;
    expect(e1?.patch).toEqual({
      dollarRateId: null,
      priceInTmt: '200',
      displayPriceTmt: '200',
    });

    const r2 = changeCell(
      row,
      e1,
      { id: row.id, field: 'usd', value: 12 },
      RATES,
    );
    expect('edit' in r2 && r2.edit?.patch).toEqual({
      dollarRateId: null,
      price: '12',
      priceInTmt: '240',
      displayPriceTmt: '240',
    });
    expect('edit' in r2 && r2.edit?.source).toBe('usd');
  });

  it('reverts changes when typing the saved value back and returns null when empty', () => {
    const row = makePrice({ salePriceTmt: '150' });
    const r1 = changeCell(
      row,
      undefined,
      { id: row.id, field: 'usd', value: 15 },
      RATES,
    );
    const e1 = 'edit' in r1 ? r1.edit! : undefined;
    const r2 = changeCell(
      row,
      e1,
      { id: row.id, field: 'usd', value: 10 },
      RATES,
    );
    expect('edit' in r2 && r2.edit).toBeNull();

    const s1 = changeCell(
      row,
      undefined,
      { id: row.id, field: 'sale', value: null },
      RATES,
    );
    expect('edit' in s1 && s1.edit?.patch).toEqual({ salePriceTmt: null });
    const s2 = changeCell(
      row,
      'edit' in s1 ? s1.edit! : undefined,
      { id: row.id, field: 'sale', value: 150 },
      RATES,
    );
    expect('edit' in s2 && s2.edit).toBeNull();
  });

  it('validates invalid values and missing rates', () => {
    const row = makePrice();
    expect(
      changeCell(row, undefined, { id: row.id, field: 'usd', value: 0 }, RATES),
    ).toEqual({ error: 'invalid' });
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'usd', value: -5 },
        RATES,
      ),
    ).toEqual({ error: 'invalid' });
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'usd', value: Number.NaN },
        RATES,
      ),
    ).toEqual({ error: 'invalid' });
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'usd', value: Number.POSITIVE_INFINITY },
        RATES,
      ),
    ).toEqual({ error: 'invalid' });
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'tmt', value: null },
        RATES,
      ),
    ).toEqual({ error: 'invalid' });
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'display', value: 0 },
        RATES,
      ),
    ).toEqual({ error: 'invalid' });
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'sale', value: 0 },
        RATES,
      ),
    ).toEqual({ error: 'invalid' });
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'sale', value: -10 },
        RATES,
      ),
    ).toEqual({ error: 'invalid' });
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'name', value: '   ' },
        RATES,
      ),
    ).toEqual({ error: 'invalid' });
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'outOfStock', value: 'yes' },
        RATES,
      ),
    ).toEqual({ error: 'invalid' });
    expect(
      changeCell(row, undefined, { id: row.id, field: 'usd', value: 10 }, []),
    ).toEqual({ error: 'noRate' });
    expect(
      changeCell(row, undefined, { id: row.id, field: 'tmt', value: 200 }, []),
    ).toEqual({ error: 'noRate' });
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'rate', value: 99 },
        RATES,
      ),
    ).toEqual({ error: 'noRate' });
  });

  it('rejects amounts above 1e9, tmt whose derived USD rounds to 0, and drops legacy NaN money strings', () => {
    const row = makePrice({ dollarRateId: 1 });
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'usd', value: 1e9 + 1 },
        RATES,
      ),
    ).toEqual({ error: 'invalid' });
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'tmt', value: 1e9 + 1 },
        RATES,
      ),
    ).toEqual({ error: 'invalid' });
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'display', value: 1e9 + 1 },
        RATES,
      ),
    ).toEqual({ error: 'invalid' });
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'sale', value: 1e9 + 1 },
        RATES,
      ),
    ).toEqual({ error: 'invalid' });
    expect(
      'edit' in
        changeCell(
          row,
          undefined,
          { id: row.id, field: 'usd', value: 1e9 },
          RATES,
        ),
    ).toBe(true);

    // 0.05 TMT at rate 20 -> 0.0025 USD -> parsePrice rounds to 0.
    expect(
      changeCell(
        row,
        undefined,
        { id: row.id, field: 'tmt', value: 0.05 },
        RATES,
      ),
    ).toEqual({ error: 'invalid' });

    // Legacy 'NaN' priceInTmt copied back by switching rate back to saved must not enter the patch.
    const legacyRow = makePrice({
      dollarRateId: 1,
      price: '10',
      priceInTmt: 'NaN',
      displayPriceTmt: null,
    });
    const toRate2 = changeCell(
      legacyRow,
      undefined,
      { id: legacyRow.id, field: 'rate', value: 2 },
      RATES,
    );
    const e1 = 'edit' in toRate2 ? toRate2.edit! : undefined;
    expect(e1?.patch).toEqual({
      dollarRateId: 2,
      priceInTmt: '250',
      displayPriceTmt: '250',
    });

    const backToRate1 = changeCell(
      legacyRow,
      e1,
      { id: legacyRow.id, field: 'rate', value: 1 },
      RATES,
    );
    expect('edit' in backToRate1 && backToRate1.edit).toBeNull();

    // With a pinned display, switching back keeps the display and omits legacy 'NaN' manat.
    const pinned = changeCell(
      legacyRow,
      e1,
      { id: legacyRow.id, field: 'display', value: 255 },
      RATES,
    );
    const backPinned = changeCell(
      legacyRow,
      'edit' in pinned ? pinned.edit! : undefined,
      { id: legacyRow.id, field: 'rate', value: 1 },
      RATES,
    );
    expect('edit' in backPinned && backPinned.edit?.patch).toEqual({
      displayPriceTmt: '255',
    });
  });

  it('preserves base from existing edit, clears queued, and keeps only conflict notice', () => {
    const row = makePrice();
    const olderBase = { ...baseOf(row), name: 'Old Name' };
    const theirs = { ...baseOf(row), name: 'Server Name' };

    const conflictEdit: SheetEdit = {
      id: row.id,
      base: olderBase,
      patch: { name: 'My Name' },
      queued: true,
      notice: 'conflict',
      theirs,
    };
    const r1 = changeCell(
      row,
      conflictEdit,
      { id: row.id, field: 'category', value: 'cat-2' },
      RATES,
    );
    expect('edit' in r1 && r1.edit).toEqual({
      id: row.id,
      base: olderBase,
      patch: { name: 'My Name', categoryId: 'cat-2' },
      notice: 'conflict',
      theirs,
    });

    const repricedEdit: SheetEdit = {
      id: row.id,
      base: olderBase,
      patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
      source: 'usd',
      queued: true,
      notice: 'repriced',
    };
    const r2 = changeCell(
      row,
      repricedEdit,
      { id: row.id, field: 'outOfStock', value: true },
      RATES,
    );
    expect('edit' in r2 && r2.edit).toEqual({
      id: row.id,
      base: olderBase,
      patch: {
        price: '12',
        priceInTmt: '240',
        displayPriceTmt: '240',
        isOutOfStock: true,
      },
      source: 'usd',
    });

    const choiceGoneEdit: SheetEdit = {
      id: row.id,
      base: baseOf(row),
      patch: { dollarRateId: 99, priceInTmt: '250', displayPriceTmt: '250' },
      notice: 'choiceGone',
    };
    // Editing name preserves choiceGone until rate or category is fixed.
    const stillGone = changeCell(
      row,
      choiceGoneEdit,
      { id: row.id, field: 'name', value: 'Renamed' },
      RATES,
    );
    expect('edit' in stillGone && stillGone.edit?.notice).toBe('choiceGone');

    // Picking a valid rate or category clears choiceGone.
    const fixedRate = changeCell(
      row,
      choiceGoneEdit,
      { id: row.id, field: 'rate', value: 2 },
      RATES,
    );
    expect('edit' in fixedRate && fixedRate.edit?.notice).toBeUndefined();

    const fixedCategory = changeCell(
      row,
      {
        id: row.id,
        base: baseOf(row),
        patch: { categoryId: 'gone-cat' },
        notice: 'choiceGone',
      },
      { id: row.id, field: 'category', value: 'cat-2' },
      RATES,
    );
    expect(
      'edit' in fixedCategory && fixedCategory.edit?.notice,
    ).toBeUndefined();
  });
});

describe('applyChanges', () => {
  it('applies a paste as one history step and reports failed cells', () => {
    const p1 = makePrice({ id: 'p1' });
    const p2 = makePrice({ id: 'p2', name: 'Galaxy' });
    const map = makeMap([p1, p2]);
    const initial: SheetEdits = {};

    const changes: CellChange[] = [
      { id: 'p1', field: 'usd', value: 12 },
      { id: 'p2', field: 'name', value: 'Galaxy S25' },
      { id: 'p2', field: 'usd', value: -1 },
      { id: 'missing', field: 'name', value: 'Ghost' },
    ];

    const res = applyChanges(initial, map, changes, RATES);
    expect(initial).toEqual({});
    expect(Object.keys(res.edits)).toEqual(['p1', 'p2']);
    expect(res.edits.p1.patch.price).toBe('12');
    expect(res.edits.p2.patch.name).toBe('Galaxy S25');
    expect(res.failed).toEqual([
      { id: 'p2', field: 'usd', value: -1 },
      { id: 'missing', field: 'name', value: 'Ghost' },
    ]);
    expect(res.step).toEqual({
      before: { p1: undefined, p2: undefined },
      after: { p1: res.edits.p1, p2: res.edits.p2 },
    });
  });

  it('applies usd before tmt in a paste and skips tmt when it matches usd derivation', () => {
    const row = makePrice({ id: 'p1', dollarRateId: 3 });
    const map = makeMap([row]);

    // At rate 19.6, 10.5 USD -> 206 TMT. Pasting tmt before usd still keeps usd source.
    const sameRes = applyChanges(
      {},
      map,
      [
        { id: 'p1', field: 'tmt', value: 206 },
        { id: 'p1', field: 'usd', value: 10.5 },
      ],
      RATES,
    );
    expect(sameRes.edits.p1.patch).toEqual({
      price: '10.5',
      priceInTmt: '206',
      displayPriceTmt: '210',
    });
    expect(sameRes.edits.p1.source).toBe('usd');

    // When pasted tmt differs from what usd gives, tmt wins.
    const diffRes = applyChanges(
      {},
      map,
      [
        { id: 'p1', field: 'usd', value: 10.5 },
        { id: 'p1', field: 'tmt', value: 250 },
      ],
      RATES,
    );
    expect(diffRes.edits.p1.patch).toEqual({
      price: '12.76',
      priceInTmt: '250',
      displayPriceTmt: '250',
    });
    expect(diffRes.edits.p1.source).toBe('tmt');
  });

  it('returns null step when no row actually changes', () => {
    const row = makePrice({ id: 'p1' });
    const map = makeMap([row]);
    const edits: SheetEdits = {};
    const res = applyChanges(
      edits,
      map,
      [{ id: 'p1', field: 'name', value: row.name }],
      RATES,
    );
    expect(res.edits).toBe(edits);
    expect(res.step).toBeNull();
    expect(res.failed).toEqual([]);
  });

  it('orders rate, usd, tmt, display when copying a whole row onto another rate', () => {
    // Destination row uses rate 1 (20); pasted whole row comes from rate 2 (25)
    // in grid column order: name, tmt, usd, rate, display, sale.
    const dest = makePrice({
      id: 'p1',
      dollarRateId: 1,
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    const map = makeMap([dest]);

    const res = applyChanges(
      {},
      map,
      [
        { id: 'p1', field: 'name', value: 'Copied Item' },
        { id: 'p1', field: 'tmt', value: 300 },
        { id: 'p1', field: 'usd', value: 12 },
        { id: 'p1', field: 'rate', value: 2 },
        { id: 'p1', field: 'display', value: 315 },
        { id: 'p1', field: 'sale', value: 280 },
      ],
      RATES,
    );
    const patched = applyPatch(dest, res.edits.p1);
    expect(patched.name).toBe('Copied Item');
    expect(patched.dollarRateId).toBe(2);
    expect(patched.price).toBe('12');
    expect(patched.priceInTmt).toBe('300');
    expect(patched.displayPriceTmt).toBe('315');
    expect(patched.salePriceTmt).toBe('280');

    // Also when tmt differs from usd * rate (pinned manat), tmt wins over usd and display still pins last.
    const resCustomTmt = applyChanges(
      {},
      map,
      [
        { id: 'p1', field: 'tmt', value: 305 },
        { id: 'p1', field: 'usd', value: 12 },
        { id: 'p1', field: 'rate', value: 2 },
        { id: 'p1', field: 'display', value: 320 },
      ],
      RATES,
    );
    const patchedCustom = applyPatch(dest, resCustomTmt.edits.p1);
    expect(patchedCustom.dollarRateId).toBe(2);
    expect(patchedCustom.priceInTmt).toBe('305');
    expect(patchedCustom.price).toBe('12.2');
    expect(patchedCustom.displayPriceTmt).toBe('320');
  });

  it('applies pasted tmt when pasted usd matches saved usd without recalculating usd', () => {
    // Saved USD 10, rate 20, manat 195; paste usd 10 + tmt 200.
    const row1 = makePrice({
      id: 'p1',
      dollarRateId: 1,
      price: '10',
      priceInTmt: '195',
      displayPriceTmt: '200',
    });
    const res1 = applyChanges(
      {},
      makeMap([row1]),
      [
        { id: 'p1', field: 'usd', value: 10 },
        { id: 'p1', field: 'tmt', value: 200 },
      ],
      RATES,
    );
    expect(res1.edits.p1.patch).toEqual({ priceInTmt: '200' });
    expect('price' in res1.edits.p1.patch).toBe(false);
    expect(res1.edits.p1.rate).toBe(20);

    // USD 10.01 at 19.5 -> tmtFromUsd is 196; saved manat 190, pasted 196: USD must stay 10.01.
    const rates195: SheetRate[] = [
      { id: 1, name: 'Default', rate: 19.5, isDefault: true },
    ];
    const row2 = makePrice({
      id: 'p2',
      dollarRateId: 1,
      price: '10.01',
      priceInTmt: '190',
      displayPriceTmt: '190',
    });
    const res2 = applyChanges(
      {},
      makeMap([row2]),
      [
        { id: 'p2', field: 'usd', value: 10.01 },
        { id: 'p2', field: 'tmt', value: 196 },
      ],
      rates195,
    );
    expect(res2.edits.p2.patch).toEqual({
      priceInTmt: '196',
      displayPriceTmt: '200',
    });
    expect('price' in res2.edits.p2.patch).toBe(false);
    expect(applyPatch(row2, res2.edits.p2).price).toBe('10.01');
    expect(res2.edits.p2.rate).toBe(19.5);
  });
});

describe('history', () => {
  it('supports undo, redo, clears future on push, caps at 200, and forgets saved ids', () => {
    const p1 = makePrice({ id: 'p1' });
    const p2 = makePrice({ id: 'p2', name: 'Pixel' });
    const map = makeMap([p1, p2]);

    let edits: SheetEdits = {};
    let history = emptyHistory();
    expect(undo(history, edits)).toBeNull();
    expect(redo(history, edits)).toBeNull();

    const r1 = applyChanges(
      edits,
      map,
      [{ id: 'p1', field: 'name', value: 'A' }],
      RATES,
    );
    edits = r1.edits;
    history = pushStep(history, r1.step!);

    const r2 = applyChanges(
      edits,
      map,
      [{ id: 'p2', field: 'name', value: 'B' }],
      RATES,
    );
    edits = r2.edits;
    history = pushStep(history, r2.step!);

    const u1 = undo(history, edits)!;
    expect(u1.edits.p2).toBeUndefined();
    expect(u1.edits.p1.patch.name).toBe('A');
    expect(u1.history.future).toHaveLength(1);

    const redone = redo(u1.history, u1.edits)!;
    expect(redone.edits.p2.patch.name).toBe('B');
    expect(redone.history.future).toHaveLength(0);

    // Pushing after undo clears future.
    const u2 = undo(redone.history, redone.edits)!;
    const r3 = applyChanges(
      u2.edits,
      map,
      [{ id: 'p1', field: 'name', value: 'C' }],
      RATES,
    );
    const h3 = pushStep(u2.history, r3.step!);
    expect(h3.future).toHaveLength(0);

    // forgetIds drops only steps touching the saved id across past and future.
    const u3 = undo(h3, r3.edits)!;
    const afterForget = forgetIds(u3.history, ['p1']);
    expect(afterForget.past).toHaveLength(0);
    expect(afterForget.future).toHaveLength(0);

    const mixedHistory = pushStep(pushStep(emptyHistory(), r1.step!), r2.step!);
    const keptP1 = forgetIds(mixedHistory, ['p2']);
    expect(keptP1.past).toEqual([r1.step!]);

    // Cap at 200 steps.
    let capped = emptyHistory();
    for (let i = 0; i < 210; i += 1) {
      capped = pushStep(capped, {
        before: { p1: undefined },
        after: {
          p1: { id: 'p1', base: baseOf(p1), patch: { name: `N${i}` } },
        },
      });
    }
    expect(capped.past).toHaveLength(200);
    expect(capped.past[0].after.p1?.patch.name).toBe('N10');
    expect(capped.past[199].after.p1?.patch.name).toBe('N209');
  });
});

describe('settleSaved', () => {
  it('drops unchanged sent edits and rebases edits modified in flight', () => {
    const row1 = makePrice({ id: 'p1' });
    const row2 = makePrice({ id: 'p2', name: 'Old' });

    const sent: SheetEdits = {
      p1: {
        id: 'p1',
        base: baseOf(row1),
        patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
        source: 'usd',
      },
      p2: {
        id: 'p2',
        base: baseOf(row2),
        patch: { price: '15', priceInTmt: '300', displayPriceTmt: '300' },
        source: 'usd',
      },
    };

    const current: SheetEdits = {
      p1: { ...sent.p1, queued: true },
      // Admin also renamed p2 while the money save was in flight.
      p2: {
        ...sent.p2,
        patch: { ...sent.p2.patch, name: 'New Name' },
      },
    };

    const saved1 = makePrice({
      id: 'p1',
      price: '12',
      priceInTmt: '240',
      displayPriceTmt: '240',
    });
    const saved2 = makePrice({
      id: 'p2',
      name: 'Old',
      price: '15',
      priceInTmt: '300',
      displayPriceTmt: '300',
    });

    const settled = settleSaved(current, sent, [saved1, saved2]);
    expect(settled.p1).toBeUndefined();
    expect(settled.p2).toEqual({
      id: 'p2',
      base: baseOf(saved2),
      patch: { name: 'New Name' },
    });
  });

  it('keeps newer money edits re-based on the saved row', () => {
    const row = makePrice({ id: 'p1' });
    const sent: SheetEdits = {
      p1: {
        id: 'p1',
        base: baseOf(row),
        patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
        source: 'usd',
      },
    };
    const current: SheetEdits = {
      p1: {
        id: 'p1',
        base: baseOf(row),
        patch: { price: '14', priceInTmt: '280', displayPriceTmt: '280' },
        source: 'usd',
      },
    };
    const saved = makePrice({
      id: 'p1',
      price: '12',
      priceInTmt: '240',
      displayPriceTmt: '240',
    });

    const settled = settleSaved(current, sent, [saved]);
    expect(settled.p1).toEqual({
      id: 'p1',
      base: baseOf(saved),
      patch: { price: '14', priceInTmt: '280', displayPriceTmt: '280' },
      source: 'usd',
    });
  });

  it('restores base values when the admin undoes or partially reverts an edit while saving', () => {
    const row1 = makePrice({
      id: 'p1',
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    const row2 = makePrice({
      id: 'p2',
      name: 'Old Name',
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    const legacyRow = makePrice({
      id: 'p3',
      price: 'NaN',
      priceInTmt: '200',
      displayPriceTmt: null,
    });

    const sent: SheetEdits = {
      p1: {
        id: 'p1',
        base: baseOf(row1),
        patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
        source: 'usd',
      },
      p2: {
        id: 'p2',
        base: baseOf(row2),
        patch: {
          name: 'New Name',
          price: '12',
          priceInTmt: '240',
          displayPriceTmt: '240',
        },
        source: 'usd',
      },
      p3: {
        id: 'p3',
        base: baseOf(legacyRow),
        patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
        source: 'usd',
      },
    };

    // p1 and p3 were fully undone in flight; p2 had only name reverted in flight.
    const current: SheetEdits = {
      p2: {
        id: 'p2',
        base: baseOf(row2),
        patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
        source: 'usd',
      },
    };

    const saved1 = makePrice({
      id: 'p1',
      price: '12',
      priceInTmt: '240',
      displayPriceTmt: '240',
    });
    const saved2 = makePrice({
      id: 'p2',
      name: 'New Name',
      price: '12',
      priceInTmt: '240',
      displayPriceTmt: '240',
    });
    const saved3 = makePrice({
      id: 'p3',
      price: '12',
      priceInTmt: '240',
      displayPriceTmt: '240',
    });

    const settled = settleSaved(current, sent, [saved1, saved2, saved3]);
    expect(settled.p1).toEqual({
      id: 'p1',
      base: baseOf(saved1),
      patch: { price: '10', priceInTmt: '200', displayPriceTmt: '200' },
    });
    expect(settled.p2).toEqual({
      id: 'p2',
      base: baseOf(saved2),
      patch: { name: 'Old Name' },
    });
    // Legacy 'NaN' price is skipped; valid priceInTmt '200' and null displayPriceTmt are restored.
    expect(settled.p3).toEqual({
      id: 'p3',
      base: baseOf(saved3),
      patch: { priceInTmt: '200', displayPriceTmt: null },
    });
  });

  it('restores null for every nullable field when reverted during a save', () => {
    const row = makePrice({
      id: 'p1',
      displayPriceTmt: null,
      salePriceTmt: null,
      categoryId: null,
      dollarRateId: null,
    });
    const sent: SheetEdits = {
      p1: {
        id: 'p1',
        base: baseOf(row),
        patch: {
          displayPriceTmt: '250',
          salePriceTmt: '180',
          categoryId: 'cat-2',
          dollarRateId: 2,
        },
      },
    };
    const saved = makePrice({
      id: 'p1',
      displayPriceTmt: '250',
      salePriceTmt: '180',
      categoryId: 'cat-2',
      dollarRateId: 2,
    });

    const settled = settleSaved({}, sent, [saved]);
    expect(settled.p1).toEqual({
      id: 'p1',
      base: baseOf(saved),
      patch: {
        displayPriceTmt: null,
        salePriceTmt: null,
        categoryId: null,
        dollarRateId: null,
      },
    });
  });
});

describe('markResults', () => {
  it('sets conflict, missing, saleInvalid and choiceGone notices and clears queued', () => {
    const p1 = makePrice({ id: 'p1' });
    const p2 = makePrice({ id: 'p2' });
    const p3 = makePrice({ id: 'p3' });
    const p4 = makePrice({ id: 'p4' });
    const serverP1 = makePrice({ id: 'p1', name: 'Changed Elsewhere' });

    const edits: SheetEdits = {
      p1: { id: 'p1', base: baseOf(p1), patch: { name: 'Mine' }, queued: true },
      p2: { id: 'p2', base: baseOf(p2), patch: { name: 'Gone' }, queued: true },
      p3: {
        id: 'p3',
        base: baseOf(p3),
        patch: { salePriceTmt: '300' },
        queued: true,
      },
      p4: {
        id: 'p4',
        base: baseOf(p4),
        patch: { dollarRateId: 2, priceInTmt: '250', displayPriceTmt: '250' },
        rate: 25,
        queued: true,
      },
    };

    const marked = markResults(edits, {
      conflicts: [serverP1],
      missing: ['p2'],
      saleInvalid: ['p3'],
      choiceGone: ['p4'],
    });

    expect(edits.p1.queued).toBe(true);
    expect(marked.p1).toEqual({
      id: 'p1',
      base: baseOf(p1),
      patch: { name: 'Mine' },
      notice: 'conflict',
      theirs: baseOf(serverP1),
    });
    expect(marked.p2).toEqual({
      id: 'p2',
      base: baseOf(p2),
      patch: { name: 'Gone' },
      notice: 'missing',
    });
    expect(marked.p3).toEqual({
      id: 'p3',
      base: baseOf(p3),
      patch: { salePriceTmt: '300' },
      notice: 'saleInvalid',
    });
    expect(marked.p4).toEqual({
      id: 'p4',
      base: baseOf(p4),
      patch: { dollarRateId: 2, priceInTmt: '250', displayPriceTmt: '250' },
      rate: 25,
      notice: 'choiceGone',
    });
  });
});

describe('rebase', () => {
  it('marks missing rows with notice missing', () => {
    const p1 = makePrice({ id: 'p1' });
    const edits: SheetEdits = {
      p1: { id: 'p1', base: baseOf(p1), patch: { name: 'New' }, queued: true },
    };
    const next = rebase(edits, new Map(), RATES);
    expect(next.p1).toEqual({
      id: 'p1',
      base: baseOf(p1),
      patch: { name: 'New' },
      notice: 'missing',
    });
  });

  it('drops edits already applied on the server', () => {
    const p1 = makePrice({ id: 'p1' });
    const fresh = makePrice({ id: 'p1', name: 'New' });
    const edits: SheetEdits = {
      p1: { id: 'p1', base: baseOf(p1), patch: { name: 'New' }, queued: true },
    };
    const next = rebase(edits, makeMap([fresh]), RATES);
    expect(next.p1).toBeUndefined();
  });

  it('keeps non-conflicting edits and refreshes base for untouched groups', () => {
    const p1 = makePrice({
      id: 'p1',
      name: 'Old',
      price: '10',
      priceInTmt: '200',
    });
    const fresh = makePrice({
      id: 'p1',
      name: 'Old',
      price: '15',
      priceInTmt: '300',
      displayPriceTmt: '300',
      categoryId: 'cat-2',
    });
    const edits: SheetEdits = {
      p1: {
        id: 'p1',
        base: baseOf(p1),
        patch: { name: 'Renamed' },
        queued: true,
      },
    };
    const next = rebase(edits, makeMap([fresh]), RATES);
    expect(next.p1).toEqual({
      id: 'p1',
      base: baseOf(fresh),
      patch: { name: 'Renamed' },
      queued: true,
    });
  });

  it('auto-reprices a USD-driven edit when the dollar rate moves', () => {
    const p1 = makePrice({
      id: 'p1',
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    const edits: SheetEdits = {
      p1: {
        id: 'p1',
        base: baseOf(p1),
        patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
        source: 'usd',
        queued: true,
      },
    };
    const newRates: SheetRate[] = [
      { id: 1, name: 'Default', rate: 22, isDefault: true },
    ];
    const fresh = makePrice({
      id: 'p1',
      price: '10',
      priceInTmt: '220',
      displayPriceTmt: '220',
    });

    const next = rebase(edits, makeMap([fresh]), newRates);
    expect(next.p1).toEqual({
      id: 'p1',
      base: baseOf(fresh),
      patch: { price: '12', priceInTmt: '264', displayPriceTmt: '270' },
      source: 'usd',
      rate: 22,
      notice: 'repriced',
    });
  });

  it('reprices when edit.rate differs from current rate even without conflict or USD edit', () => {
    // Row stays on rate 1 (20) on the server, while admin moved it to rate 2 (25).
    // Rate 2 then moves to 26 on the server: no conflict on the row, yet rate moved.
    const p1 = makePrice({
      id: 'p1',
      dollarRateId: 1,
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    const edits: SheetEdits = {
      p1: {
        id: 'p1',
        base: baseOf(p1),
        patch: { dollarRateId: 2, priceInTmt: '250', displayPriceTmt: '250' },
        rate: 25,
        queued: true,
      },
    };
    const updatedRates: SheetRate[] = [
      { id: 1, name: 'Default', rate: 20, isDefault: true },
      { id: 2, name: 'Bazar', rate: 26, isDefault: false },
    ];

    const next = rebase(edits, makeMap([p1]), updatedRates);
    expect(next.p1).toEqual({
      id: 'p1',
      base: baseOf(p1),
      patch: { dollarRateId: 2, priceInTmt: '260', displayPriceTmt: '260' },
      rate: 26,
      notice: 'repriced',
    });
  });

  it('marks choiceGone when patch.dollarRateId is no longer present in rates', () => {
    const p1 = makePrice({ id: 'p1', dollarRateId: 1 });
    const edits: SheetEdits = {
      p1: {
        id: 'p1',
        base: baseOf(p1),
        patch: { dollarRateId: 2, priceInTmt: '250', displayPriceTmt: '250' },
        rate: 25,
        queued: true,
      },
    };
    const onlyDefault: SheetRate[] = [
      { id: 1, name: 'Default', rate: 20, isDefault: true },
    ];

    const next = rebase(edits, makeMap([p1]), onlyDefault);
    expect(next.p1).toEqual({
      id: 'p1',
      base: baseOf(p1),
      patch: { dollarRateId: 2, priceInTmt: '250', displayPriceTmt: '250' },
      rate: 25,
      notice: 'choiceGone',
    });
  });

  it('marks conflict when rate moves on a TMT-driven or display-pinned edit', () => {
    const p1 = makePrice({
      id: 'p1',
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    const p2 = makePrice({
      id: 'p2',
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    const newRates: SheetRate[] = [
      { id: 1, name: 'Default', rate: 22, isDefault: true },
    ];
    const fresh1 = makePrice({
      id: 'p1',
      price: '10',
      priceInTmt: '220',
      displayPriceTmt: '220',
    });
    const fresh2 = makePrice({
      id: 'p2',
      price: '10',
      priceInTmt: '220',
      displayPriceTmt: '220',
    });

    const edits: SheetEdits = {
      // TMT-driven
      p1: {
        id: 'p1',
        base: baseOf(p1),
        patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
        source: 'tmt',
        queued: true,
      },
      // Display-pinned (source cleared)
      p2: {
        id: 'p2',
        base: baseOf(p2),
        patch: { price: '12', priceInTmt: '240', displayPriceTmt: '255' },
        queued: true,
      },
    };

    const next = rebase(edits, makeMap([fresh1, fresh2]), newRates);
    expect(next.p1.notice).toBe('conflict');
    expect(next.p1.theirs).toEqual(baseOf(fresh1));
    expect(next.p1.queued).toBeUndefined();
    expect(next.p2.notice).toBe('conflict');
    expect(next.p2.theirs).toEqual(baseOf(fresh2));
  });

  it('marks conflict when fresh USD changed or a non-money field also conflicts', () => {
    const p1 = makePrice({ id: 'p1', name: 'Old' });
    const p2 = makePrice({ id: 'p2', name: 'Old' });
    const newRates: SheetRate[] = [
      { id: 1, name: 'Default', rate: 22, isDefault: true },
    ];

    const edits: SheetEdits = {
      p1: {
        id: 'p1',
        base: baseOf(p1),
        patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
        source: 'usd',
      },
      p2: {
        id: 'p2',
        base: baseOf(p2),
        patch: {
          name: 'Mine',
          price: '12',
          priceInTmt: '240',
          displayPriceTmt: '240',
        },
        source: 'usd',
      },
    };

    // p1: someone else changed USD on server.
    const fresh1 = makePrice({
      id: 'p1',
      price: '11',
      priceInTmt: '242',
      displayPriceTmt: '250',
    });
    // p2: rate moved AND someone else renamed p2.
    const fresh2 = makePrice({
      id: 'p2',
      name: 'Theirs',
      price: '10',
      priceInTmt: '220',
      displayPriceTmt: '220',
    });

    const next = rebase(edits, makeMap([fresh1, fresh2]), newRates);
    expect(next.p1.notice).toBe('conflict');
    expect(next.p1.theirs).toEqual(baseOf(fresh1));
    expect(next.p2.notice).toBe('conflict');
    expect(next.p2.theirs).toEqual(baseOf(fresh2));
  });

  it('marks conflict when someone pinned display on the server without a rate move', () => {
    const p1 = makePrice({
      id: 'p1',
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    const edits: SheetEdits = {
      p1: {
        id: 'p1',
        base: baseOf(p1),
        patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
        source: 'usd',
      },
    };
    const fresh = makePrice({
      id: 'p1',
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '250',
    });

    const next = rebase(edits, makeMap([fresh]), RATES);
    expect(next.p1.notice).toBe('conflict');
    expect(next.p1.theirs).toEqual(baseOf(fresh));
  });

  it('preserves object references for unchanged edits and the edits map itself', () => {
    const p1 = makePrice({ id: 'p1', name: 'A' });
    const p2 = makePrice({ id: 'p2', name: 'B' });
    const edit1: SheetEdit = {
      id: 'p1',
      base: baseOf(p1),
      patch: { name: 'A1' },
      queued: true,
    };
    const edit2: SheetEdit = {
      id: 'p2',
      base: baseOf(p2),
      patch: { name: 'B1' },
    };
    const edits: SheetEdits = { p1: edit1, p2: edit2 };

    // Nothing changed on server -> returns the exact same edits object and edit references.
    const same = rebase(edits, makeMap([p1, p2]), RATES);
    expect(same).toBe(edits);
    expect(same.p1).toBe(edit1);
    expect(same.p2).toBe(edit2);

    // Only p2 changed on server -> returns a new map, but p1 keeps its exact SheetEdit reference.
    const fresh2 = makePrice({ id: 'p2', name: 'B1' });
    const partial = rebase(edits, makeMap([p1, fresh2]), RATES);
    expect(partial).not.toBe(edits);
    expect(partial.p1).toBe(edit1);
    expect(partial.p2).toBeUndefined();
  });

  it('preserves a pinned shown price on rate move while updating priceInTmt, and keeps display-only conflict', () => {
    const ratesBefore: SheetRate[] = [
      { id: 1, name: 'A', rate: 20, isDefault: true },
      { id: 2, name: 'B', rate: 19.5, isDefault: false },
    ];
    const ratesAfter: SheetRate[] = [
      { id: 1, name: 'A', rate: 20, isDefault: true },
      { id: 2, name: 'B', rate: 20, isDefault: false },
    ];
    const row = makePrice({
      id: 'p1',
      dollarRateId: 1,
      price: '60',
      priceInTmt: '1200',
      displayPriceTmt: '1200',
    });

    // Order 1: switch to B, then type shown 1290.
    const s1 = changeCell(
      row,
      undefined,
      { id: row.id, field: 'rate', value: 2 },
      ratesBefore,
    );
    const e1 = 'edit' in s1 ? s1.edit! : undefined;
    const s2 = changeCell(
      row,
      e1,
      { id: row.id, field: 'display', value: 1290 },
      ratesBefore,
    );
    const eRateThenDisplay = 'edit' in s2 ? s2.edit! : undefined;
    expect(eRateThenDisplay?.rate).toBe(19.5);

    // Order 2: type shown 1290 first, then switch to B.
    const d1 = changeCell(
      row,
      undefined,
      { id: row.id, field: 'display', value: 1290 },
      ratesBefore,
    );
    const eDisplayOnly = 'edit' in d1 ? d1.edit! : undefined;
    expect(eDisplayOnly?.rate).toBeUndefined();
    const d2 = changeCell(
      row,
      eDisplayOnly,
      { id: row.id, field: 'rate', value: 2 },
      ratesBefore,
    );
    const eDisplayThenRate = 'edit' in d2 ? d2.edit! : undefined;
    expect(eDisplayThenRate?.rate).toBe(19.5);

    // Rebase both orders when B moves to 20: priceInTmt updates to 1200, display stays 1290.
    const rebased1 = rebase(
      { p1: eRateThenDisplay! },
      makeMap([row]),
      ratesAfter,
    );
    expect(rebased1.p1).toEqual({
      id: 'p1',
      base: baseOf(row),
      patch: { dollarRateId: 2, priceInTmt: '1200', displayPriceTmt: '1290' },
      rate: 20,
      notice: 'repriced',
    });

    const rebased2 = rebase(
      { p1: eDisplayThenRate! },
      makeMap([row]),
      ratesAfter,
    );
    expect(rebased2.p1).toEqual({
      id: 'p1',
      base: baseOf(row),
      patch: { dollarRateId: 2, priceInTmt: '1200', displayPriceTmt: '1290' },
      rate: 20,
      notice: 'repriced',
    });

    // Also when the row's own rate moves (conflict-branch reprice): USD edit + pinned display.
    const u1 = changeCell(
      row,
      undefined,
      { id: row.id, field: 'usd', value: 65 },
      ratesBefore,
    );
    const u2 = changeCell(
      row,
      'edit' in u1 ? u1.edit! : undefined,
      { id: row.id, field: 'display', value: 1290 },
      ratesBefore,
    );
    const eUsdPinned = 'edit' in u2 ? u2.edit! : undefined;
    expect(eUsdPinned?.rate).toBe(20);
    const ratesAMoved: SheetRate[] = [
      { id: 1, name: 'A', rate: 21, isDefault: true },
      { id: 2, name: 'B', rate: 19.5, isDefault: false },
    ];
    const freshA = makePrice({
      id: 'p1',
      dollarRateId: 1,
      price: '60',
      priceInTmt: '1260',
      displayPriceTmt: '1260',
    });
    const rebasedUsdPinned = rebase(
      { p1: eUsdPinned! },
      makeMap([freshA]),
      ratesAMoved,
    );
    expect(rebasedUsdPinned.p1).toEqual({
      id: 'p1',
      base: baseOf(freshA),
      patch: { price: '65', priceInTmt: '1365', displayPriceTmt: '1290' },
      rate: 21,
      notice: 'repriced',
    });

    // A display-only edit with no rate still conflicts when the server reprices the row.
    const rebasedDisplayOnly = rebase(
      { p1: eDisplayOnly! },
      makeMap([freshA]),
      ratesAMoved,
    );
    expect(rebasedDisplayOnly.p1.notice).toBe('conflict');
    expect(rebasedDisplayOnly.p1.theirs).toEqual(baseOf(freshA));

    // When the pinned display matches base.displayPriceTmt (so displayPriceTmt is omitted
    // from the patch), rebase still preserves regularPriceOf(edit.base) as pinned.
    const pinnedBaseRow = makePrice({
      id: 'p2',
      dollarRateId: 1,
      price: '60',
      priceInTmt: '1200',
      displayPriceTmt: '1290',
    });
    const pb1 = changeCell(
      pinnedBaseRow,
      undefined,
      { id: pinnedBaseRow.id, field: 'rate', value: 2 },
      ratesBefore,
    );
    const pb2 = changeCell(
      pinnedBaseRow,
      'edit' in pb1 ? pb1.edit! : undefined,
      { id: pinnedBaseRow.id, field: 'display', value: 1290 },
      ratesBefore,
    );
    const ePinnedFromBase = 'edit' in pb2 ? pb2.edit! : undefined;
    expect(ePinnedFromBase?.patch).toEqual({
      dollarRateId: 2,
      priceInTmt: '1170',
    });
    expect(ePinnedFromBase?.rate).toBe(19.5);
    const rebasedFromBase = rebase(
      { p2: ePinnedFromBase! },
      makeMap([pinnedBaseRow]),
      ratesAfter,
    );
    expect(rebasedFromBase.p2).toEqual({
      id: 'p2',
      base: baseOf(pinnedBaseRow),
      patch: { dollarRateId: 2, priceInTmt: '1200', displayPriceTmt: '1290' },
      rate: 20,
      notice: 'repriced',
    });
  });

  it('treats null dollarRateId as the default rate when rebasing and checking conflicts', () => {
    const ratesBefore: SheetRate[] = [
      { id: 1, name: 'Default', rate: 19.5, isDefault: true },
      { id: 2, name: 'Bazar', rate: 25, isDefault: false },
    ];
    const ratesAfter: SheetRate[] = [
      { id: 1, name: 'Default', rate: 20, isDefault: true },
      { id: 2, name: 'Bazar', rate: 25, isDefault: false },
    ];
    const baseRow = makePrice({
      id: 'p1',
      dollarRateId: null,
      price: '10',
      priceInTmt: '195',
      displayPriceTmt: '200',
    });
    const res = changeCell(
      baseRow,
      undefined,
      { id: baseRow.id, field: 'usd', value: 12 },
      ratesBefore,
    );
    const edit = 'edit' in res ? res.edit! : undefined;
    expect(edit?.rate).toBe(19.5);

    // Default rate (id 1) moves to 20 and server row now has dollarRateId: 1.
    const freshDefault = makePrice({
      id: 'p1',
      dollarRateId: 1,
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    const rebased = rebase({ p1: edit! }, makeMap([freshDefault]), ratesAfter);
    expect(rebased.p1).toEqual({
      id: 'p1',
      base: baseOf(freshDefault),
      patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
      source: 'usd',
      rate: 20,
      notice: 'repriced',
    });

    // Moving to a non-default rate (id 2) still conflicts.
    const freshOther = makePrice({
      id: 'p1',
      dollarRateId: 2,
      price: '10',
      priceInTmt: '250',
      displayPriceTmt: '250',
    });
    const conflicted = rebase({ p1: edit! }, makeMap([freshOther]), ratesAfter);
    expect(conflicted.p1.notice).toBe('conflict');
    expect(conflicted.p1.theirs).toEqual(baseOf(freshOther));

    // Direct hasConflict check with defaultRateId.
    const sameMoneyDefault = makePrice({
      id: 'p1',
      dollarRateId: 1,
      price: '10',
      priceInTmt: '195',
      displayPriceTmt: '200',
    });
    expect(
      hasConflict(
        baseOf(baseRow),
        baseOf(sameMoneyDefault),
        { price: '12' },
        1,
      ),
    ).toBe(false);
    expect(
      hasConflict(baseOf(baseRow), baseOf(freshOther), { price: '12' }, 1),
    ).toBe(true);
  });
});

describe('keepMine', () => {
  it('rebases onto current, recomputes manat for usd source, and clears notice/theirs', () => {
    const oldRow = makePrice({
      id: 'p1',
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    const currentRow = makePrice({
      id: 'p1',
      price: '11',
      priceInTmt: '242',
      displayPriceTmt: '250',
    });
    const newRates: SheetRate[] = [
      { id: 1, name: 'Default', rate: 22, isDefault: true },
    ];
    const edit: SheetEdit = {
      id: 'p1',
      base: baseOf(oldRow),
      patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
      source: 'usd',
      notice: 'conflict',
      theirs: baseOf(currentRow),
    };

    expect(keepMine(edit, currentRow, newRates)).toEqual({
      id: 'p1',
      base: baseOf(currentRow),
      patch: { price: '12', priceInTmt: '264', displayPriceTmt: '270' },
      source: 'usd',
      rate: 22,
    });

    // Also updates rate and recomputes manat for a rate-only edit with edit.rate set.
    const rateOnlyEdit: SheetEdit = {
      id: 'p1',
      base: baseOf(oldRow),
      patch: { dollarRateId: 2, priceInTmt: '250', displayPriceTmt: '250' },
      rate: 25,
      notice: 'conflict',
      theirs: baseOf(currentRow),
    };
    const ratesWithBazar: SheetRate[] = [
      { id: 1, name: 'Default', rate: 22, isDefault: true },
      { id: 2, name: 'Bazar', rate: 26, isDefault: false },
    ];
    expect(keepMine(rateOnlyEdit, currentRow, ratesWithBazar)).toEqual({
      id: 'p1',
      base: baseOf(currentRow),
      patch: { dollarRateId: 2, priceInTmt: '286', displayPriceTmt: '290' },
      rate: 26,
    });
  });

  it('returns null when keeping mine yields no difference from current', () => {
    const oldRow = makePrice({ id: 'p1', name: 'Old' });
    const currentRow = makePrice({ id: 'p1', name: 'Same' });
    const edit: SheetEdit = {
      id: 'p1',
      base: baseOf(oldRow),
      patch: { name: 'Same' },
      notice: 'conflict',
      theirs: baseOf(currentRow),
    };
    expect(keepMine(edit, currentRow, RATES)).toBeNull();
  });

  it('preserves a pinned shown price in keepMine while updating priceInTmt', () => {
    const oldRow = makePrice({
      id: 'p1',
      dollarRateId: 1,
      price: '60',
      priceInTmt: '1200',
      displayPriceTmt: '1200',
    });
    const currentRow = makePrice({
      id: 'p1',
      dollarRateId: 1,
      price: '62',
      priceInTmt: '1302',
      displayPriceTmt: '1310',
    });
    const newRates: SheetRate[] = [
      { id: 1, name: 'Default', rate: 21, isDefault: true },
    ];
    const edit: SheetEdit = {
      id: 'p1',
      base: baseOf(oldRow),
      patch: { price: '65', priceInTmt: '1300', displayPriceTmt: '1290' },
      rate: 20,
      notice: 'conflict',
      theirs: baseOf(currentRow),
    };
    expect(keepMine(edit, currentRow, newRates)).toEqual({
      id: 'p1',
      base: baseOf(currentRow),
      patch: { price: '65', priceInTmt: '1365', displayPriceTmt: '1290' },
      rate: 21,
    });
  });
});

describe('reviewReasons', () => {
  it('flags moves above BIG_CHANGE_RATIO and sales that stop being active unless cleared', () => {
    const pBig = makePrice({
      id: 'big',
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    const pExact = makePrice({
      id: 'exact',
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
    });
    const pSaleEnds = makePrice({
      id: 'sale-ends',
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
      salePriceTmt: '180',
    });
    const pSaleCleared = makePrice({
      id: 'sale-cleared',
      price: '10',
      priceInTmt: '200',
      displayPriceTmt: '200',
      salePriceTmt: '180',
    });

    const edits: SheetEdits = {
      big: {
        id: 'big',
        base: baseOf(pBig),
        patch: { price: '13.5', priceInTmt: '270', displayPriceTmt: '270' },
      },
      // Exactly 30% is not above BIG_CHANGE_RATIO.
      exact: {
        id: 'exact',
        base: baseOf(pExact),
        patch: { price: '13', priceInTmt: '260', displayPriceTmt: '260' },
      },
      // Drops regular price below 180 without clearing salePriceTmt.
      'sale-ends': {
        id: 'sale-ends',
        base: baseOf(pSaleEnds),
        patch: { price: '8.5', priceInTmt: '170', displayPriceTmt: '170' },
      },
      // Explicitly clearing salePriceTmt does not trigger saleEnds.
      'sale-cleared': {
        id: 'sale-cleared',
        base: baseOf(pSaleCleared),
        patch: { salePriceTmt: null },
      },
    };

    const reasons = reviewReasons(
      edits,
      makeMap([pBig, pExact, pSaleEnds, pSaleCleared]),
    );
    expect(reasons).toEqual([
      {
        id: 'big',
        big: true,
        saleEnds: false,
        fromTmt: '200',
        toTmt: '270',
        fromUsd: '10',
        toUsd: '13.5',
        fromShown: '200',
        toShown: '270',
        fromSale: null,
        toSale: null,
      },
      {
        id: 'sale-ends',
        big: false,
        saleEnds: true,
        fromTmt: '200',
        toTmt: '170',
        fromUsd: '10',
        toUsd: '8.5',
        fromShown: '200',
        toShown: '170',
        fromSale: '180',
        toSale: null,
      },
    ]);
  });

  it('flags big shown and sale price changes, ignores normal 10% sales and cleared sales', () => {
    const pShown = makePrice({
      id: 'shown-drop',
      price: '60',
      priceInTmt: '1200',
      displayPriceTmt: '1290',
    });
    const pBigSale = makePrice({
      id: 'big-sale',
      price: '60',
      priceInTmt: '1200',
      displayPriceTmt: '1290',
    });
    const pNormalSale = makePrice({
      id: 'normal-sale',
      price: '60',
      priceInTmt: '1200',
      displayPriceTmt: '1290',
    });
    const pClearBigSale = makePrice({
      id: 'clear-big-sale',
      price: '60',
      priceInTmt: '1200',
      displayPriceTmt: '1290',
      salePriceTmt: '129',
    });

    const edits: SheetEdits = {
      'shown-drop': {
        id: 'shown-drop',
        base: baseOf(pShown),
        patch: { displayPriceTmt: '129' },
      },
      'big-sale': {
        id: 'big-sale',
        base: baseOf(pBigSale),
        patch: { salePriceTmt: '129' },
      },
      'normal-sale': {
        id: 'normal-sale',
        base: baseOf(pNormalSale),
        patch: { salePriceTmt: '1161' },
      },
      'clear-big-sale': {
        id: 'clear-big-sale',
        base: baseOf(pClearBigSale),
        patch: { salePriceTmt: null },
      },
    };

    const reasons = reviewReasons(
      edits,
      makeMap([pShown, pBigSale, pNormalSale, pClearBigSale]),
    );
    expect(reasons).toEqual([
      {
        id: 'shown-drop',
        big: true,
        saleEnds: false,
        fromTmt: '1200',
        toTmt: '1200',
        fromUsd: '60',
        toUsd: '60',
        fromShown: '1290',
        toShown: '129',
        fromSale: null,
        toSale: null,
      },
      {
        id: 'big-sale',
        big: true,
        saleEnds: false,
        fromTmt: '1200',
        toTmt: '1200',
        fromUsd: '60',
        toUsd: '60',
        fromShown: '1290',
        toShown: '1290',
        fromSale: null,
        toSale: '129',
      },
    ]);
  });
});

describe('toRequest', () => {
  it('chunks edits by SHEET_SAVE_CHUNK and strips client-only fields', () => {
    expect(toRequest([])).toEqual([]);

    const edits: SheetEdit[] = Array.from(
      { length: SHEET_SAVE_CHUNK + 3 },
      (_, idx) => {
        const row = makePrice({ id: `p${idx}` });
        return {
          id: row.id,
          base: baseOf(row),
          patch: { name: `N${idx}` },
          source: 'usd',
          queued: true,
          notice: 'repriced',
        };
      },
    );

    const chunks = toRequest(edits);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toHaveLength(SHEET_SAVE_CHUNK);
    expect(chunks[1]).toHaveLength(3);
    expect(Object.keys(chunks[0][0]).sort()).toEqual(['base', 'id', 'patch']);

    const row = makePrice({ id: 'p-rate' });
    const withRate = toRequest([
      {
        id: row.id,
        base: baseOf(row),
        patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
        source: 'usd',
        rate: 20,
      },
    ]);
    expect(withRate).toEqual([
      [
        {
          id: row.id,
          base: baseOf(row),
          patch: { price: '12', priceInTmt: '240', displayPriceTmt: '240' },
          rate: 20,
        },
      ],
    ]);
  });
});

describe('scale', () => {
  it('handles 5000 rows in applyChanges, rebase, and reviewReasons cleanly', () => {
    const rows = Array.from({ length: 5000 }, (_, i) =>
      makePrice({ id: `r${i}`, name: `Item ${i}` }),
    );
    const map = makeMap(rows);
    const changes: CellChange[] = rows.map((r) => ({
      id: r.id,
      field: 'usd',
      value: 15,
    }));

    const applied = applyChanges({}, map, changes, RATES);
    expect(applied.failed).toHaveLength(0);
    expect(Object.keys(applied.edits)).toHaveLength(5000);
    expect(applied.step).not.toBeNull();

    const rebased = rebase(applied.edits, map, RATES);
    expect(Object.keys(rebased)).toHaveLength(5000);

    const reasons = reviewReasons(rebased, map);
    expect(reasons).toHaveLength(5000);
    expect(reasons[0].big).toBe(true);
  });
});
