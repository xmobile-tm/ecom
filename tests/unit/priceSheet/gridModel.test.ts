import { describe, expect, it } from 'vitest';

import { parseBulkOp } from '@/pages/admin/prices/sheet/amounts';
import {
  bulkChanges,
  cellCopyText,
  cellText,
  clearSaleChanges,
  COLUMN_INDEX,
  COLUMNS,
  fillChanges,
  pasteChanges,
  selectedIdsInColumn,
  summarizeSelection,
  toChange,
  visibleColumns,
  type SheetColumnId,
} from '@/pages/admin/prices/sheet/gridModel';
import type { SheetRow } from '@/pages/admin/prices/sheet/rows';
import type {
  SheetEdits,
  SheetPrice,
  SheetRate,
} from '@/pages/admin/prices/sheet/types';
import { parseHiddenColumns } from '@/pages/admin/prices/sheet/useHiddenColumns';

const NOW = new Date('2026-01-01T00:00:00.000Z');

const RATES: SheetRate[] = [
  { id: 1, name: 'Default', rate: 19.5, isDefault: true },
  { id: 2, name: 'Special', rate: 20, isDefault: false },
];

const CATEGORIES = new Map<string, string>([
  ['c1', 'Phones'],
  ['c2', 'Accessories'],
  ['c3', 'Duplicate'],
  ['c4', 'Duplicate'],
]);

function makePrice(overrides: Partial<SheetPrice> = {}): SheetPrice {
  return {
    id: 'p1',
    name: 'iPhone 15',
    price: '100',
    priceInTmt: '1950',
    displayPriceTmt: '1950',
    salePriceTmt: null,
    categoryId: 'c1',
    productId: null,
    dollarRateId: null,
    outOfStockAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    priceCheckedAt: NOW,
    product: null,
    ...overrides,
  };
}

describe('COLUMNS', () => {
  it('defines columns in the expected order with read-only flags', () => {
    expect(COLUMNS.map((c) => c.id)).toEqual([
      'no',
      'name',
      'tmt',
      'usd',
      'tkm',
      'rate',
      'display',
      'sale',
      'category',
      'outOfStock',
    ]);
    expect(COLUMNS[COLUMN_INDEX.no].readOnly).toBe(true);
    expect(COLUMNS[COLUMN_INDEX.tkm].readOnly).toBe(true);
    expect(COLUMNS[COLUMN_INDEX.no].field).toBeNull();
    expect(COLUMNS[COLUMN_INDEX.tkm].field).toBeNull();
    expect(COLUMNS[COLUMN_INDEX.tmt].readOnly).toBe(false);
    expect(COLUMNS[COLUMN_INDEX.usd].field).toBe('usd');
  });
});

describe('cellText and cellCopyText', () => {
  it('formats display text with thousands separators and raw copy text without them', () => {
    const price = makePrice({
      price: '1250.5',
      priceInTmt: '24384.75',
      displayPriceTmt: '24390',
      salePriceTmt: '22000.50',
      dollarRateId: 2,
      categoryId: 'c1',
      outOfStockAt: NOW,
    });

    expect(cellText(price, 'no', 3, RATES, CATEGORIES)).toBe('3');
    expect(cellText(price, 'name', 3, RATES, CATEGORIES)).toBe('iPhone 15');
    expect(cellText(price, 'tmt', 3, RATES, CATEGORIES)).toBe('24,384.75');
    expect(cellText(price, 'usd', 3, RATES, CATEGORIES)).toBe('1,250.5');
    expect(cellText(price, 'tkm', 3, RATES, CATEGORIES)).toBe('121,923.75');
    expect(cellText(price, 'rate', 3, RATES, CATEGORIES)).toBe('20');
    expect(cellText(price, 'display', 3, RATES, CATEGORIES)).toBe('24,390');
    expect(cellText(price, 'sale', 3, RATES, CATEGORIES)).toBe('22,000.5');
    expect(cellText(price, 'category', 3, RATES, CATEGORIES)).toBe('Phones');
    expect(cellText(price, 'outOfStock', 3, RATES, CATEGORIES)).toBe('TRUE');

    expect(cellCopyText(price, 'tmt', 3, RATES, CATEGORIES)).toBe('24384.75');
    expect(cellCopyText(price, 'usd', 3, RATES, CATEGORIES)).toBe('1250.5');
    expect(cellCopyText(price, 'tkm', 3, RATES, CATEGORIES)).toBe('121923.75');
    expect(cellCopyText(price, 'display', 3, RATES, CATEGORIES)).toBe('24390');
    expect(cellCopyText(price, 'sale', 3, RATES, CATEGORIES)).toBe('22000.5');
  });

  it('shows empty string for NaN and blank values and falls back to default rate', () => {
    const price = makePrice({
      price: 'NaN',
      priceInTmt: '',
      displayPriceTmt: null,
      salePriceTmt: 'NaN',
      dollarRateId: null,
      categoryId: null,
      outOfStockAt: null,
    });

    expect(cellText(price, 'usd', 1, RATES, CATEGORIES)).toBe('');
    expect(cellText(price, 'tmt', 1, RATES, CATEGORIES)).toBe('');
    expect(cellText(price, 'tkm', 1, RATES, CATEGORIES)).toBe('');
    expect(cellText(price, 'display', 1, RATES, CATEGORIES)).toBe('');
    expect(cellText(price, 'sale', 1, RATES, CATEGORIES)).toBe('');
    expect(cellText(price, 'rate', 1, RATES, CATEGORIES)).toBe('19.5');
    expect(cellText(price, 'category', 1, RATES, CATEGORIES)).toBe('');
    expect(cellText(price, 'outOfStock', 1, RATES, CATEGORIES)).toBe('FALSE');
  });
});

describe('toChange', () => {
  it('parses money inputs and expressions via parseAmountInput', () => {
    expect(toChange('p1', 'usd', '1,200.50', RATES)).toEqual({
      id: 'p1',
      field: 'usd',
      value: 1200.5,
    });
    expect(toChange('p1', 'tmt', '=100+10%', RATES)).toEqual({
      id: 'p1',
      field: 'tmt',
      value: 110,
    });
    expect(toChange('p1', 'display', '2 500,25', RATES)).toEqual({
      id: 'p1',
      field: 'display',
      value: 2500.25,
    });
    expect(toChange('p1', 'usd', '0', RATES)).toBe('invalid');
    expect(toChange('p1', 'usd', '-5', RATES)).toBe('invalid');
    expect(toChange('p1', 'usd', 'abc', RATES)).toBe('invalid');
  });

  it('ignores blank on usd/tmt/display/name and clears sale on blank', () => {
    expect(toChange('p1', 'usd', '   ', RATES)).toBeNull();
    expect(toChange('p1', 'tmt', '', RATES)).toBeNull();
    expect(toChange('p1', 'display', '', RATES)).toBeNull();
    expect(toChange('p1', 'name', '   ', RATES)).toBeNull();
    expect(toChange('p1', 'sale', '   ', RATES)).toEqual({
      id: 'p1',
      field: 'sale',
      value: null,
    });
    expect(toChange('p1', 'no', '5', RATES)).toBeNull();
    expect(toChange('p1', 'tkm', '500', RATES)).toBeNull();
  });

  it('parses rate by name or number, outOfStock, and unique category name', () => {
    expect(toChange('p1', 'rate', 'special', RATES)).toEqual({
      id: 'p1',
      field: 'rate',
      value: 2,
    });
    expect(toChange('p1', 'rate', '19.5', RATES)).toEqual({
      id: 'p1',
      field: 'rate',
      value: 1,
    });
    expect(toChange('p1', 'rate', '19,5', RATES)).toEqual({
      id: 'p1',
      field: 'rate',
      value: 1,
    });
    expect(toChange('p1', 'rate', '999', RATES)).toBe('invalid');

    expect(toChange('p1', 'outOfStock', 'TRUE', RATES)).toEqual({
      id: 'p1',
      field: 'outOfStock',
      value: true,
    });
    expect(toChange('p1', 'outOfStock', '1', RATES)).toEqual({
      id: 'p1',
      field: 'outOfStock',
      value: true,
    });
    expect(toChange('p1', 'outOfStock', 'false', RATES)).toEqual({
      id: 'p1',
      field: 'outOfStock',
      value: false,
    });
    expect(toChange('p1', 'outOfStock', '0', RATES)).toEqual({
      id: 'p1',
      field: 'outOfStock',
      value: false,
    });
    expect(toChange('p1', 'outOfStock', 'yes', RATES)).toBe('invalid');

    expect(toChange('p1', 'category', 'Phones', RATES, CATEGORIES)).toEqual({
      id: 'p1',
      field: 'category',
      value: 'c1',
    });
    expect(toChange('p1', 'category', 'Duplicate', RATES, CATEGORIES)).toBe(
      'invalid',
    );
    expect(toChange('p1', 'category', 'Unknown', RATES, CATEGORIES)).toBe(
      'invalid',
    );
    expect(toChange('p1', 'category', 'Phones', RATES)).toBe('invalid');
  });
});

describe('pasteChanges', () => {
  const rows: SheetRow[] = [
    { kind: 'section', key: 's1', title: 'Phones' },
    { kind: 'price', id: 'p1', no: 1 },
    { kind: 'section', key: 's2', title: 'Cases' },
    { kind: 'price', id: 'p2', no: 1 },
    { kind: 'price', id: 'p3', no: 2 },
  ];

  it('lines up row for row including section rows and skips sections and read-only cols', () => {
    const values = [
      ['1', 'Phone A', '1000', '50', '5000'],
      ['', 'Cases', 'not-a-number', 'bad', ''],
      ['1', 'Case B', '200', '10', '1000'],
    ];
    const result = pasteChanges(rows, [0, 1], values, null, RATES, CATEGORIES);

    expect(result.invalid).toEqual([]);
    expect(result.changes).toEqual([
      { id: 'p1', field: 'name', value: 'Phone A' },
      { id: 'p1', field: 'tmt', value: 1000 },
      { id: 'p1', field: 'usd', value: 50 },
      { id: 'p2', field: 'name', value: 'Case B' },
      { id: 'p2', field: 'tmt', value: 200 },
      { id: 'p2', field: 'usd', value: 10 },
    ]);
  });

  it('fills a larger selection when pasting a single value', () => {
    const result = pasteChanges(
      rows,
      [COLUMN_INDEX.usd, 1],
      [['99']],
      { x: COLUMN_INDEX.usd, y: 1, width: 1, height: 4 },
      RATES,
      CATEGORIES,
    );

    expect(result.invalid).toEqual([]);
    expect(result.changes).toEqual([
      { id: 'p1', field: 'usd', value: 99 },
      { id: 'p2', field: 'usd', value: 99 },
      { id: 'p3', field: 'usd', value: 99 },
    ]);
  });

  it('tiles a block only when selection is an exact multiple of the block', () => {
    const plainRows: SheetRow[] = [
      { kind: 'price', id: 'p1', no: 1 },
      { kind: 'price', id: 'p2', no: 2 },
      { kind: 'price', id: 'p3', no: 3 },
      { kind: 'price', id: 'p4', no: 4 },
    ];
    const block = [['10'], ['20']];

    // 4 is a multiple of 2 -> tiles.
    const tiled = pasteChanges(
      plainRows,
      [COLUMN_INDEX.usd, 0],
      block,
      { x: COLUMN_INDEX.usd, y: 0, width: 1, height: 4 },
      RATES,
    );
    expect(tiled.changes).toEqual([
      { id: 'p1', field: 'usd', value: 10 },
      { id: 'p2', field: 'usd', value: 20 },
      { id: 'p3', field: 'usd', value: 10 },
      { id: 'p4', field: 'usd', value: 20 },
    ]);

    // 3 is not a multiple of 2 -> pastes once at top-left.
    const notTiled = pasteChanges(
      plainRows,
      [COLUMN_INDEX.usd, 0],
      block,
      { x: COLUMN_INDEX.usd, y: 0, width: 1, height: 3 },
      RATES,
    );
    expect(notTiled.changes).toEqual([
      { id: 'p1', field: 'usd', value: 10 },
      { id: 'p2', field: 'usd', value: 20 },
    ]);
  });

  it('strips trailing empty rows from clipboard newlines and reports invalid cells', () => {
    const result = pasteChanges(
      rows,
      [COLUMN_INDEX.usd, 1],
      [['120'], []],
      null,
      RATES,
    );
    expect(result).toEqual({
      changes: [{ id: 'p1', field: 'usd', value: 120 }],
      invalid: [],
    });

    const bad = pasteChanges(
      rows,
      [COLUMN_INDEX.usd, 1],
      [['oops']],
      null,
      RATES,
    );
    expect(bad).toEqual({ changes: [], invalid: ['oops'] });
  });

  it('skips section rows and extends range when pasting plain prices across a section', () => {
    const sectioned: SheetRow[] = [
      { kind: 'price', id: 'a', no: 1 },
      { kind: 'price', id: 'b', no: 2 },
      { kind: 'section', key: 's', title: 'Cases' },
      { kind: 'price', id: 'c', no: 1 },
      { kind: 'price', id: 'd', no: 2 },
    ];
    const result = pasteChanges(
      sectioned,
      [COLUMN_INDEX.usd, 0],
      [['10'], ['20'], ['30'], ['40']],
      null,
      RATES,
    );
    expect(result.invalid).toEqual([]);
    expect(result.changes).toEqual([
      { id: 'a', field: 'usd', value: 10 },
      { id: 'b', field: 'usd', value: 20 },
      { id: 'c', field: 'usd', value: 30 },
      { id: 'd', field: 'usd', value: 40 },
    ]);
  });

  it('drops misaligned banner rows, never writes section titles as names, and never clears sales from banner rows', () => {
    const sectioned: SheetRow[] = [
      { kind: 'price', id: 'a', no: 1 },
      { kind: 'section', key: 's', title: 'Cases' },
      { kind: 'price', id: 'b', no: 1 },
      { kind: 'price', id: 'c', no: 2 },
    ];

    // Copied with a named banner row at index 2 (misaligned with section at index 1),
    // covering name..sale: banner row has empty sale cell and 'Cases' in name.
    const namedBanner = [
      ['Item A', '200', '10', '1000', '20', '200', '180'],
      ['Item B', '400', '20', '2000', '20', '400', '350'],
      ['Cases', '', '', '', '', '', ''],
      ['Item C', '600', '30', '3000', '20', '600', '550'],
    ];
    const resNamed = pasteChanges(
      sectioned,
      [COLUMN_INDEX.name, 0],
      namedBanner,
      null,
      RATES,
    );
    expect(resNamed.invalid).toEqual([]);
    expect(resNamed.changes.filter((c) => c.field === 'name')).toEqual([
      { id: 'a', field: 'name', value: 'Item A' },
      { id: 'b', field: 'name', value: 'Item B' },
      { id: 'c', field: 'name', value: 'Item C' },
    ]);
    expect(resNamed.changes.filter((c) => c.field === 'sale')).toEqual([
      { id: 'a', field: 'sale', value: 180 },
      { id: 'b', field: 'sale', value: 350 },
      { id: 'c', field: 'sale', value: 550 },
    ]);

    // Nameless paste (display + sale) with an empty banner row between filled rows.
    const namelessBanner = [
      ['200', '180'],
      ['', ''],
      ['400', '350'],
      ['600', '550'],
    ];
    const resNameless = pasteChanges(
      sectioned,
      [COLUMN_INDEX.display, 0],
      namelessBanner,
      null,
      RATES,
    );
    expect(resNameless.invalid).toEqual([]);
    expect(resNameless.changes).toEqual([
      { id: 'a', field: 'display', value: 200 },
      { id: 'a', field: 'sale', value: 180 },
      { id: 'b', field: 'display', value: 400 },
      { id: 'b', field: 'sale', value: 350 },
      { id: 'c', field: 'display', value: 600 },
      { id: 'c', field: 'sale', value: 550 },
    ]);

    // Direct paste of a section title into a product name is ignored.
    const directSectionTitle = pasteChanges(
      sectioned,
      [COLUMN_INDEX.name, 0],
      [['Cases']],
      null,
      RATES,
    );
    expect(directSectionTitle).toEqual({ changes: [], invalid: [] });
  });

  it('handles name-only pastes both aligned with and crossing section rows', () => {
    const sectioned: SheetRow[] = [
      { kind: 'price', id: 'a', no: 1 },
      { kind: 'section', key: 's', title: 'Cases' },
      { kind: 'price', id: 'b', no: 1 },
    ];

    // Aligned with section title -> row-for-row.
    const aligned = pasteChanges(
      sectioned,
      [COLUMN_INDEX.name, 0],
      [['Phone A'], ['Cases'], ['Case B']],
      null,
      RATES,
    );
    expect(aligned.changes).toEqual([
      { id: 'a', field: 'name', value: 'Phone A' },
      { id: 'b', field: 'name', value: 'Case B' },
    ]);

    // Plain list of 2 names across section -> skips section and lands on a and b.
    const plain = pasteChanges(
      sectioned,
      [COLUMN_INDEX.name, 0],
      [['Phone A'], ['Case B']],
      null,
      RATES,
    );
    expect(plain.changes).toEqual([
      { id: 'a', field: 'name', value: 'Phone A' },
      { id: 'b', field: 'name', value: 'Case B' },
    ]);
  });
});

describe('fillChanges', () => {
  const p1 = makePrice({
    id: 'p1',
    price: '100',
    priceInTmt: '1950',
    dollarRateId: 2,
    categoryId: 'c1',
    salePriceTmt: null,
  });
  const p2 = makePrice({
    id: 'p2',
    price: '200',
    priceInTmt: '3900',
    dollarRateId: 1,
    categoryId: 'c2',
    salePriceTmt: '3500',
  });
  const p3 = makePrice({
    id: 'p3',
    price: '300',
    priceInTmt: '5850',
    dollarRateId: 1,
    categoryId: 'c2',
    salePriceTmt: '5000',
  });
  const pricesById = new Map<string, SheetPrice>([
    ['p1', p1],
    ['p2', p2],
    ['p3', p3],
  ]);
  const rows: SheetRow[] = [
    { kind: 'price', id: 'p1', no: 1 },
    { kind: 'section', key: 's', title: 'Next' },
    { kind: 'price', id: 'p2', no: 1 },
    { kind: 'price', id: 'p3', no: 2 },
  ];

  it('repeats source cells and copies raw ids for rate and category', () => {
    const rateChanges = fillChanges(
      rows,
      { x: COLUMN_INDEX.rate, y: 0, width: 1, height: 1 },
      { x: COLUMN_INDEX.rate, y: 0, width: 1, height: 4 },
      pricesById,
      {},
    );
    expect(rateChanges).toEqual([
      { id: 'p2', field: 'rate', value: 2 },
      { id: 'p3', field: 'rate', value: 2 },
    ]);

    const catChanges = fillChanges(
      rows,
      { x: COLUMN_INDEX.category, y: 0, width: 1, height: 1 },
      { x: COLUMN_INDEX.category, y: 0, width: 1, height: 4 },
      pricesById,
      {},
    );
    expect(catChanges).toEqual([
      { id: 'p2', field: 'category', value: 'c1' },
      { id: 'p3', field: 'category', value: 'c1' },
    ]);
  });

  it('uses pending edits from source cells and supports filling upward', () => {
    const edits: SheetEdits = {
      p3: {
        id: 'p3',
        base: {
          name: p3.name,
          price: p3.price,
          priceInTmt: p3.priceInTmt,
          displayPriceTmt: p3.displayPriceTmt,
          salePriceTmt: p3.salePriceTmt,
          categoryId: p3.categoryId,
          dollarRateId: p3.dollarRateId,
          isOutOfStock: false,
        },
        patch: { price: '444' },
      },
    };
    const changes = fillChanges(
      rows,
      { x: COLUMN_INDEX.usd, y: 3, width: 1, height: 1 },
      { x: COLUMN_INDEX.usd, y: 0, width: 1, height: 4 },
      pricesById,
      edits,
    );
    expect(changes).toEqual([
      { id: 'p1', field: 'usd', value: 444 },
      { id: 'p2', field: 'usd', value: 444 },
    ]);
  });

  it('keeps multi-row fill pattern in phase across section rows downward and upward', () => {
    const p4 = makePrice({ id: 'p4', price: '400', priceInTmt: '7800' });
    const fourPrices = new Map<string, SheetPrice>([
      ['p1', p1],
      ['p2', p2],
      ['p3', p3],
      ['p4', p4],
    ]);
    const sectioned: SheetRow[] = [
      { kind: 'price', id: 'p1', no: 1 },
      { kind: 'price', id: 'p2', no: 2 },
      { kind: 'section', key: 's', title: 'Next' },
      { kind: 'price', id: 'p3', no: 1 },
      { kind: 'price', id: 'p4', no: 2 },
    ];

    // Downward fill from [p1, p2] across [section] into [p3, p4] -> p3 gets p1, p4 gets p2.
    const down = fillChanges(
      sectioned,
      { x: COLUMN_INDEX.usd, y: 0, width: 1, height: 2 },
      { x: COLUMN_INDEX.usd, y: 0, width: 1, height: 5 },
      fourPrices,
      {},
    );
    expect(down).toEqual([
      { id: 'p3', field: 'usd', value: 100 },
      { id: 'p4', field: 'usd', value: 200 },
    ]);

    // Upward fill from [p3, p4] across [section] into [p1, p2] -> p1 gets p3, p2 gets p4.
    const up = fillChanges(
      sectioned,
      { x: COLUMN_INDEX.usd, y: 3, width: 1, height: 2 },
      { x: COLUMN_INDEX.usd, y: 0, width: 1, height: 5 },
      fourPrices,
      {},
    );
    expect(up).toEqual([
      { id: 'p1', field: 'usd', value: 300 },
      { id: 'p2', field: 'usd', value: 400 },
    ]);
  });
});

describe('bulkChanges', () => {
  const p1 = makePrice({
    id: 'p1',
    price: '100',
    priceInTmt: '1950',
    displayPriceTmt: '1950',
    salePriceTmt: '1800',
  });
  const p2 = makePrice({
    id: 'p2',
    price: 'NaN',
    priceInTmt: '500',
    displayPriceTmt: '500',
    salePriceTmt: null,
  });
  const pricesById = new Map<string, SheetPrice>([
    ['p1', p1],
    ['p2', p2],
  ]);
  const rows: SheetRow[] = [
    { kind: 'section', key: 's1', title: 'Phones' },
    { kind: 'price', id: 'p1', no: 1 },
    { kind: 'price', id: 'p2', no: 2 },
  ];

  it('applies op to selected money cells that have a value and skips tmt when usd is also selected', () => {
    const op = parseBulkOp('+10%')!;
    // Selection spans tmt (2), usd (3), tkm (4), rate (5), display (6), sale (7).
    const changes = bulkChanges(
      rows,
      [{ x: COLUMN_INDEX.tmt, y: 0, width: 6, height: 3 }],
      op,
      pricesById,
      {},
    );

    expect(changes).toEqual([
      { id: 'p1', field: 'usd', value: 110 },
      { id: 'p1', field: 'display', value: 2145 },
      { id: 'p1', field: 'sale', value: 1980 },
      // p2 has NaN usd and null sale; tmt skipped because usd is also selected.
      { id: 'p2', field: 'display', value: 550 },
    ]);
  });

  it('deduplicates overlapping multi-rect ranges and changes tmt when usd is not selected', () => {
    const op = parseBulkOp('+50')!;
    const changes = bulkChanges(
      rows,
      [
        { x: COLUMN_INDEX.tmt, y: 1, width: 1, height: 2 },
        { x: COLUMN_INDEX.tmt, y: 1, width: 1, height: 1 },
      ],
      op,
      pricesById,
      {},
    );

    expect(changes).toEqual([
      { id: 'p1', field: 'tmt', value: 2000 },
      { id: 'p2', field: 'tmt', value: 550 },
    ]);
  });
});

describe('clearSaleChanges, summarizeSelection, and selectedIdsInColumn', () => {
  const p1 = makePrice({ id: 'p1', price: '100', salePriceTmt: '900' });
  const p2 = makePrice({ id: 'p2', price: '250', salePriceTmt: null });
  const pricesById = new Map<string, SheetPrice>([
    ['p1', p1],
    ['p2', p2],
  ]);
  const rows: SheetRow[] = [
    { kind: 'section', key: 's1', title: 'Phones' },
    { kind: 'price', id: 'p1', no: 1 },
    { kind: 'price', id: 'p2', no: 2 },
  ];

  it('clears only non-empty sale cells', () => {
    const changes = clearSaleChanges(
      rows,
      [{ x: COLUMN_INDEX.usd, y: 0, width: 6, height: 3 }],
      pricesById,
      {},
    );
    expect(changes).toEqual([{ id: 'p1', field: 'sale', value: null }]);
  });

  it('computes selection ids, cell count, and money sum', () => {
    const moneySummary = summarizeSelection(
      rows,
      [{ x: COLUMN_INDEX.usd, y: 0, width: 1, height: 3 }],
      pricesById,
      {},
    );
    expect(moneySummary).toEqual({ ids: ['p1', 'p2'], count: 2, sum: 350 });

    const nameSummary = summarizeSelection(
      rows,
      [{ x: COLUMN_INDEX.name, y: 1, width: 1, height: 2 }],
      pricesById,
      {},
    );
    expect(nameSummary).toEqual({ ids: ['p1', 'p2'], count: 2, sum: null });
  });

  it('collects unique price ids in a column', () => {
    expect(
      selectedIdsInColumn(
        rows,
        [{ x: COLUMN_INDEX.rate, y: 0, width: 1, height: 3 }],
        COLUMN_INDEX.rate,
      ),
    ).toEqual(['p1', 'p2']);
  });
});

describe('hidden columns', () => {
  const p1 = makePrice({
    id: 'p1',
    price: '100',
    priceInTmt: '1950',
    displayPriceTmt: '1950',
    salePriceTmt: '900',
    dollarRateId: 2,
  });
  const p2 = makePrice({
    id: 'p2',
    price: '200',
    priceInTmt: '3900',
    displayPriceTmt: '3900',
    salePriceTmt: '1800',
    dollarRateId: 1,
  });
  const pricesById = new Map<string, SheetPrice>([
    ['p1', p1],
    ['p2', p2],
  ]);
  const rows: SheetRow[] = [
    { kind: 'section', key: 's1', title: 'Phones' },
    { kind: 'price', id: 'p1', no: 1 },
    { kind: 'price', id: 'p2', no: 2 },
  ];

  it('keeps no and name visible even when listed in hidden', () => {
    const cols = visibleColumns(
      new Set<SheetColumnId>(['no', 'name', 'usd', 'sale']),
    );
    expect(cols.map((c) => c.id)).toEqual([
      'no',
      'name',
      'tmt',
      'tkm',
      'rate',
      'display',
      'category',
      'outOfStock',
    ]);
  });

  it('paste skips hidden columns and applies the next visible column rules', () => {
    // With usd hidden, the column after tmt is tkm (read-only), so a two-cell
    // paste starting at tmt writes tmt, produces no usd change, and ignores tkm.
    const noUsd = visibleColumns(new Set<SheetColumnId>(['usd']));
    const tmtIdx = noUsd.findIndex((c) => c.id === 'tmt');
    const resReadOnlyNext = pasteChanges(
      rows,
      [tmtIdx, 1],
      [['1000', '50']],
      null,
      RATES,
      CATEGORIES,
      noUsd,
    );
    expect(resReadOnlyNext).toEqual({
      changes: [{ id: 'p1', field: 'tmt', value: 1000 }],
      invalid: [],
    });

    // With usd and tkm hidden, the column after tmt is rate, so the second
    // value is validated and parsed with rate's rules (and never touches usd).
    const noUsdOrTkm = visibleColumns(new Set<SheetColumnId>(['usd', 'tkm']));
    const tmtIdx2 = noUsdOrTkm.findIndex((c) => c.id === 'tmt');
    const resRateNext = pasteChanges(
      rows,
      [tmtIdx2, 1],
      [['1000', '20']],
      null,
      RATES,
      CATEGORIES,
      noUsdOrTkm,
    );
    expect(resRateNext).toEqual({
      changes: [
        { id: 'p1', field: 'tmt', value: 1000 },
        { id: 'p1', field: 'rate', value: 2 },
      ],
      invalid: [],
    });

    const resRateInvalid = pasteChanges(
      rows,
      [tmtIdx2, 1],
      [['1000', '999']],
      null,
      RATES,
      CATEGORIES,
      noUsdOrTkm,
    );
    expect(resRateInvalid).toEqual({
      changes: [{ id: 'p1', field: 'tmt', value: 1000 }],
      invalid: ['999'],
    });
  });

  it('clearSaleChanges returns empty when sale is hidden and uses shifted index otherwise', () => {
    const noSale = visibleColumns(new Set<SheetColumnId>(['sale']));
    expect(
      clearSaleChanges(
        rows,
        [{ x: 0, y: 0, width: noSale.length, height: rows.length }],
        pricesById,
        {},
        noSale,
      ),
    ).toEqual([]);

    const noUsd = visibleColumns(new Set<SheetColumnId>(['usd']));
    const saleIdx = noUsd.findIndex((c) => c.id === 'sale');
    expect(
      clearSaleChanges(
        rows,
        [{ x: saleIdx, y: 0, width: 1, height: rows.length }],
        pricesById,
        {},
        noUsd,
      ),
    ).toEqual([
      { id: 'p1', field: 'sale', value: null },
      { id: 'p2', field: 'sale', value: null },
    ]);
  });

  it('fillChanges, bulkChanges, summarizeSelection, and selectedIdsInColumn index into visible columns', () => {
    const noUsd = visibleColumns(new Set<SheetColumnId>(['usd']));
    const tmtIdx = noUsd.findIndex((c) => c.id === 'tmt');
    const rateIdx = noUsd.findIndex((c) => c.id === 'rate');

    expect(
      fillChanges(
        rows,
        { x: rateIdx, y: 1, width: 1, height: 1 },
        { x: rateIdx, y: 1, width: 1, height: 2 },
        pricesById,
        {},
        noUsd,
      ),
    ).toEqual([{ id: 'p2', field: 'rate', value: 2 }]);

    const op = parseBulkOp('+10%')!;
    expect(
      bulkChanges(
        rows,
        [{ x: tmtIdx, y: 1, width: 3, height: 1 }],
        op,
        pricesById,
        {},
        noUsd,
      ),
    ).toEqual([{ id: 'p1', field: 'tmt', value: 2145 }]);

    expect(
      summarizeSelection(
        rows,
        [{ x: tmtIdx, y: 1, width: 1, height: 2 }],
        pricesById,
        {},
        noUsd,
      ),
    ).toEqual({ ids: ['p1', 'p2'], count: 2, sum: 5850 });

    expect(
      selectedIdsInColumn(
        rows,
        [{ x: rateIdx, y: 0, width: 1, height: rows.length }],
        rateIdx,
        undefined,
        noUsd,
      ),
    ).toEqual(['p1', 'p2']);

    expect(
      selectedIdsInColumn(
        rows,
        [{ x: noUsd.length, y: 0, width: 1, height: rows.length }],
        noUsd.length,
        undefined,
        noUsd,
      ),
    ).toEqual([]);
  });

  it('parseHiddenColumns shows all columns on bad stored values and ignores unknown or locked ids', () => {
    const badValues: Array<string | null | undefined> = [
      null,
      undefined,
      '',
      '{not-json',
      '123',
      'true',
      'null',
      '{"usd":true}',
      '["unknown", 42, null]',
      '["no", "name"]',
    ];
    for (let i = 0; i < badValues.length; i += 1) {
      const hidden = parseHiddenColumns(badValues[i]);
      expect(hidden.size).toBe(0);
      expect(visibleColumns(hidden)).toEqual(COLUMNS);
    }

    const mixed = parseHiddenColumns('["no", "name", "usd", "bogus", "sale"]');
    expect(Array.from(mixed)).toEqual(['usd', 'sale']);
  });
});
