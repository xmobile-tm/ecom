/* eslint-disable import/first */
import { describe, expect, it } from 'vitest';

import {
  buildRows,
  findCells,
  replaceText,
  type RowFilter,
  type SheetRow,
} from '@/pages/admin/prices/sheet/rows';

const isPriceRow = (
  row: SheetRow,
): row is Extract<SheetRow, { kind: 'price' }> => row.kind === 'price';
import type { SheetEdits, SheetPrice } from '@/pages/admin/prices/sheet/types';
import type { ExtendedCategory } from '@/pages/lib/types';

const EMPTY_FILTER: RowFilter = {
  text: '',
  categoryId: '',
  only: '',
  rateId: null,
};

function makeCategory(
  id: string,
  name: string,
  children: ExtendedCategory[] = [],
): ExtendedCategory {
  return {
    id,
    name,
    imgUrl: null,
    popular: false,
    predecessorId: null,
    deletedAt: null,
    successorCategories: children,
  } as unknown as ExtendedCategory;
}

function makePrice(
  overrides: Partial<SheetPrice> & { id: string },
): SheetPrice {
  return {
    name: overrides.id,
    price: '10',
    priceInTmt: '200',
    displayPriceTmt: '200',
    salePriceTmt: null,
    categoryId: null,
    dollarRateId: 1,
    outOfStockAt: null,
    checkedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as unknown as SheetPrice;
}

function makeEdit(
  price: SheetPrice,
  patch: SheetEdits[string]['patch'],
  notice?: SheetEdits[string]['notice'],
): SheetEdits[string] {
  return {
    id: price.id,
    base: {
      name: price.name,
      price: price.price,
      priceInTmt: price.priceInTmt,
      displayPriceTmt: price.displayPriceTmt,
      salePriceTmt: price.salePriceTmt,
      categoryId: price.categoryId,
      dollarRateId: price.dollarRateId,
      isOutOfStock: price.outOfStockAt != null,
    },
    patch,
    ...(notice ? { notice } : {}),
  };
}

describe('buildRows', () => {
  const categories: ExtendedCategory[] = [
    makeCategory('phones', JSON.stringify({ en: 'Phones', ru: 'Телефоны' }), [
      makeCategory('apple', JSON.stringify({ en: 'Apple', ru: 'Эппл' })),
      makeCategory('samsung', JSON.stringify({ en: 'Samsung' })),
    ]),
    makeCategory('empty-cat', JSON.stringify({ en: 'Empty' })),
    makeCategory('audio', JSON.stringify({ en: 'Audio' })),
  ];

  it('orders sections depth-first with full paths, sorts prices by name and id, and puts uncategorized last', () => {
    const prices: SheetPrice[] = [
      makePrice({ id: 'p-none', name: 'Cable', categoryId: null }),
      makePrice({ id: 'p-ghost', name: 'Adapter', categoryId: 'deleted-cat' }),
      makePrice({ id: 'p-audio', name: 'AirPods', categoryId: 'audio' }),
      makePrice({ id: 'p-b', name: 'iPhone 15', categoryId: 'apple' }),
      makePrice({ id: 'p-a', name: 'iPhone 15', categoryId: 'apple' }),
      makePrice({ id: 'p-14', name: 'iPhone 14', categoryId: 'apple' }),
      makePrice({ id: 'p-root', name: 'Feature Phone', categoryId: 'phones' }),
    ];

    const rows = buildRows(
      prices,
      categories,
      'en',
      EMPTY_FILTER,
      {},
      'No category',
    );

    expect(rows).toEqual([
      { kind: 'section', key: 'phones', title: 'Phones' },
      { kind: 'price', id: 'p-root', no: 1 },
      { kind: 'section', key: 'apple', title: 'Phones > Apple' },
      { kind: 'price', id: 'p-14', no: 1 },
      { kind: 'price', id: 'p-a', no: 2 },
      { kind: 'price', id: 'p-b', no: 3 },
      { kind: 'section', key: 'audio', title: 'Audio' },
      { kind: 'price', id: 'p-audio', no: 1 },
      { kind: 'section', key: '__uncategorized__', title: 'No category' },
      { kind: 'price', id: 'p-ghost', no: 1 },
      { kind: 'price', id: 'p-none', no: 2 },
    ]);
  });

  it('uses locale for category titles and keeps rows under their SAVED categoryId', () => {
    const p = makePrice({ id: 'p1', name: 'iPhone', categoryId: 'apple' });
    const edits: SheetEdits = {
      p1: makeEdit(p, { categoryId: 'audio' }),
    };

    const rows = buildRows(
      [p],
      categories,
      'ru',
      EMPTY_FILTER,
      edits,
      'Без категории',
    );

    expect(rows).toEqual([
      { kind: 'section', key: 'apple', title: 'Телефоны > Эппл' },
      { kind: 'price', id: 'p1', no: 1 },
    ]);
  });

  it('filters by multi-word text across saved and pending names and renumbers shown rows', () => {
    const p1 = makePrice({
      id: 'p1',
      name: 'iPhone 14 Blue',
      categoryId: 'apple',
    });
    const p2 = makePrice({
      id: 'p2',
      name: 'iPhone 15 Pro',
      categoryId: 'apple',
    });
    const p3 = makePrice({ id: 'p3', name: 'Galaxy S24', categoryId: 'apple' });
    const edits: SheetEdits = {
      p3: makeEdit(p3, { name: 'iPhone 16 Pro Max' }),
    };

    const rows = buildRows(
      [p1, p2, p3],
      categories,
      'en',
      { ...EMPTY_FILTER, text: '  pro   iphone  ' },
      edits,
      'No category',
    );

    expect(rows).toEqual([
      { kind: 'section', key: 'apple', title: 'Phones > Apple' },
      { kind: 'price', id: 'p3', no: 1 },
      { kind: 'price', id: 'p2', no: 2 },
    ]);
  });

  it('filters by categoryId including its subtree', () => {
    const prices = [
      makePrice({ id: 'p1', name: 'Root Phone', categoryId: 'phones' }),
      makePrice({ id: 'p2', name: 'iPhone', categoryId: 'apple' }),
      makePrice({ id: 'p3', name: 'Galaxy', categoryId: 'samsung' }),
      makePrice({ id: 'p4', name: 'AirPods', categoryId: 'audio' }),
    ];

    const rows = buildRows(
      prices,
      categories,
      'en',
      { ...EMPTY_FILTER, categoryId: 'phones' },
      {},
      'No category',
    );

    expect(rows.filter(isPriceRow).map((r) => r.id)).toEqual([
      'p1',
      'p2',
      'p3',
    ]);
  });

  it('filters by only: edited, attention, outOfStock, onSale, and effective rateId', () => {
    const p1 = makePrice({
      id: 'p1',
      name: 'A',
      categoryId: 'apple',
      dollarRateId: 1,
      salePriceTmt: '150',
    });
    const p2 = makePrice({
      id: 'p2',
      name: 'B',
      categoryId: 'apple',
      dollarRateId: 1,
      outOfStockAt: new Date(),
    });
    const p3 = makePrice({
      id: 'p3',
      name: 'C',
      categoryId: 'apple',
      dollarRateId: 2,
      salePriceTmt: '250', // not < 200 regular price -> not active sale
    });
    const edits: SheetEdits = {
      p1: makeEdit(p1, { dollarRateId: 2 }, 'conflict'),
      p3: makeEdit(p3, { isOutOfStock: true }),
    };

    const idsFor = (filter: Partial<RowFilter>) =>
      buildRows(
        [p1, p2, p3],
        categories,
        'en',
        { ...EMPTY_FILTER, ...filter },
        edits,
        'No category',
      )
        .filter(isPriceRow)
        .map((r) => r.id);

    expect(idsFor({ only: 'edited' })).toEqual(['p1', 'p3']);
    expect(idsFor({ only: 'attention' })).toEqual(['p1']);
    expect(idsFor({ only: 'outOfStock' })).toEqual(['p2', 'p3']);
    expect(idsFor({ only: 'onSale' })).toEqual(['p1']);
    expect(idsFor({ rateId: 2 })).toEqual(['p1', 'p3']);
    expect(idsFor({ rateId: 1 })).toEqual(['p2']);
  });
});

describe('findCells', () => {
  it('finds case-insensitive substrings in reading order on price rows only', () => {
    const rows = [
      { kind: 'section' as const, key: 's1', title: 'Apple' },
      { kind: 'price' as const, id: 'p1', no: 1 },
      { kind: 'price' as const, id: 'p2', no: 2 },
    ];
    const table: Record<string, string[]> = {
      p1: ['Apple Case', '100'],
      p2: ['Samsung', 'APPLE-2'],
    };

    const matches = findCells(
      rows,
      (row, col) => (row.kind === 'price' ? table[row.id][col] : row.title),
      [0, 1],
      'apple',
    );

    expect(matches).toEqual([
      { row: 1, col: 0 },
      { row: 2, col: 1 },
    ]);
    expect(findCells(rows, () => 'Apple', [0], '')).toEqual([]);
  });
});

describe('replaceText', () => {
  it('replaces all occurrences case-insensitively with literal query and replacement', () => {
    expect(replaceText('Pro max PRO (pro)', 'pro', 'Ultra')).toBe(
      'Ultra max Ultra (Ultra)',
    );
    expect(replaceText('a+b (a+b)', 'a+b', '$1 $& $$')).toBe(
      '$1 $& $$ ($1 $& $$)',
    );
    expect(replaceText('unchanged', '', 'x')).toBe('unchanged');
    expect(replaceText('unchanged', 'zzz', 'x')).toBe('unchanged');
  });
});
