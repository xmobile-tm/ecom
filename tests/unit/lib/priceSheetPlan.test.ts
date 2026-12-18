import { describe, expect, it } from 'vitest';

import {
  MAX_PRICE_SHEET_CHANGES,
  MAX_PRICE_SHEET_ROWS,
  planPriceSheet,
  priceSheetRowLimitError,
  type PriceSheetCurrent,
  type PriceSheetRow,
} from '@/lib/priceSheetPlan';

const RATES = [
  { id: 1, rate: 19.6, isDefault: true },
  { id: 2, rate: 20, isDefault: false },
];

const current = (over: Partial<PriceSheetCurrent> = {}): PriceSheetCurrent => ({
  id: 'p1',
  name: 'iPhone 15 128gb',
  price: '100',
  priceInTmt: '1960',
  displayPriceTmt: '1960',
  salePriceTmt: null,
  outOfStockAt: null,
  dollarRateId: null,
  ...over,
});

const row = (over: Partial<PriceSheetRow> = {}): PriceSheetRow => ({
  row: 3,
  id: 'p1',
  usd: '100',
  tmt: '',
  ...over,
});

const plan = (rows: PriceSheetRow[], prices: PriceSheetCurrent[]) =>
  planPriceSheet(
    rows,
    new Map(prices.map((price) => [price.id, price])),
    RATES,
  );

describe('planPriceSheet', () => {
  it('derives manat from a changed USD figure at the price own rate', () => {
    const result = plan([row({ usd: '110' })], [current({ dollarRateId: 2 })]);
    expect(result.errors).toEqual([]);
    expect(result.changes).toHaveLength(1);
    const [change] = result.changes;
    expect(change.from).toEqual({ usd: '100', tmt: '1960' });
    expect(change.to).toEqual({ usd: '110', tmt: '2200' });
    expect(change.data).toEqual({
      price: '110',
      priceInTmt: '2200',
      displayPriceTmt: '2200',
    });
    expect(change.row).toBe(3);
    expect(change.name).toBe('iPhone 15 128gb');
  });

  it('falls back to the default rate for an unassigned price', () => {
    const result = plan([row({ usd: '50' })], [current()]);
    expect(result.changes[0].to).toEqual({ usd: '50', tmt: '980' });
    expect(result.changes[0].data.displayPriceTmt).toBe('980');
  });

  it('pins a typed manat figure as both stored and shown price', () => {
    const result = plan([row({ tmt: '1999' })], [current()]);
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0].data).toEqual({
      priceInTmt: '1999',
      displayPriceTmt: '1999',
    });
    expect(result.changes[0].to).toEqual({ usd: '100', tmt: '1999' });
  });

  // Pasting values over the manat column turns every formula into its result.
  it('works out a typed manat figure that equals the formula result from USD', () => {
    const result = plan([row({ usd: '109.4', tmt: '2145' })], [current()]);
    expect(result.errors).toEqual([]);
    expect(result.changes[0].data).toEqual({
      price: '109.4',
      priceInTmt: '2145',
      displayPriceTmt: '2150',
    });
  });

  it('still pins a typed manat figure when no rate is on file', () => {
    const result = planPriceSheet(
      [row({ usd: '109.4', tmt: '2145' })],
      new Map([['p1', current()]]),
      [],
    );
    expect(result.errors).toEqual([]);
    expect(result.changes[0].data.displayPriceTmt).toBe('2145');
  });

  it('only sends USD when a pinned manat figure is left as it was', () => {
    const result = plan(
      [row({ usd: '120', tmt: '1999' })],
      [current({ priceInTmt: '1999', displayPriceTmt: '1999' })],
    );
    expect(result.changes[0].data).toEqual({ price: '120' });
  });

  it('treats the same number written differently as no change', () => {
    const result = plan(
      [row({ usd: '100.00', tmt: '1960.0' })],
      [current({ price: '100' })],
    );
    expect(result.changes).toEqual([]);
    expect(result.unchangedCount).toBe(1);
  });

  it('counts an untouched derived row as unchanged', () => {
    const result = plan([row()], [current()]);
    expect(result.changes).toEqual([]);
    expect(result.unchangedCount).toBe(1);
    expect(result.errors).toEqual([]);
  });

  it('accepts thousands separators', () => {
    const result = plan([row({ usd: '1,100' })], [current()]);
    expect(result.changes[0].to.usd).toBe('1100');
  });

  it('reports a price id that does not exist', () => {
    const result = plan([row({ id: 'gone' })], [current()]);
    expect(result.errors).toEqual([{ row: 3, code: 'unknownPrice' }]);
  });

  it('reports a duplicated id on the later row only', () => {
    const result = plan([row({ row: 3 }), row({ row: 9 })], [current()]);
    expect(result.errors).toEqual([
      { row: 9, code: 'duplicatePrice', name: 'iPhone 15 128gb' },
    ]);
  });

  it('reports an empty USD cell', () => {
    const result = plan([row({ usd: '' })], [current()]);
    expect(result.errors).toEqual([
      { row: 3, code: 'missingUsd', name: 'iPhone 15 128gb' },
    ]);
  });

  it('reports a USD or manat cell that is not a non-negative number', () => {
    expect(plan([row({ usd: 'abc' })], [current()]).errors).toEqual([
      { row: 3, code: 'invalidUsd', name: 'iPhone 15 128gb', value: 'abc' },
    ]);
    expect(plan([row({ usd: '-5' })], [current()]).errors[0].code).toBe(
      'invalidUsd',
    );
    expect(plan([row({ tmt: 'x' })], [current()]).errors).toEqual([
      { row: 3, code: 'invalidTmt', name: 'iPhone 15 128gb', value: 'x' },
    ]);
  });

  it('counts an untouched legacy non-number USD figure as unchanged', () => {
    const legacy = current({ price: 'NaN', priceInTmt: '1290' });
    expect(plan([row({ usd: 'NaN', tmt: '1290' })], [legacy])).toEqual({
      changes: [],
      unchangedCount: 1,
      errors: [],
    });
    expect(plan([row({ usd: 'NaN', tmt: '' })], [legacy]).unchangedCount).toBe(
      1,
    );
  });

  it('still saves a manat figure typed next to a legacy USD figure', () => {
    const result = plan(
      [row({ usd: 'NaN', tmt: '1500' })],
      [current({ price: 'NaN', priceInTmt: '1290' })],
    );
    expect(result.errors).toEqual([]);
    expect(result.changes[0].data).toEqual({
      priceInTmt: '1500',
      displayPriceTmt: '1500',
    });
    expect(result.changes[0].to).toEqual({ usd: 'NaN', tmt: '1500' });
  });

  it('still reports a non-number USD figure that differs from the stored one', () => {
    expect(
      plan([row({ usd: 'abc' })], [current({ price: 'NaN' })]).errors[0].code,
    ).toBe('invalidUsd');
  });

  it('reports a derived row when no rate is on file', () => {
    const result = planPriceSheet(
      [row({ usd: '110' })],
      new Map([['p1', current()]]),
      [],
    );
    expect(result.errors).toEqual([
      { row: 3, code: 'noRate', name: 'iPhone 15 128gb' },
    ]);
  });

  it('flags a manat move above 30% as a big change, but not one below', () => {
    // 1960 -> 2548 is exactly +30%; 2568 is above it.
    expect(plan([row({ tmt: '2548' })], [current()]).changes[0].bigChange).toBe(
      false,
    );
    expect(plan([row({ tmt: '2568' })], [current()]).changes[0].bigChange).toBe(
      true,
    );
    expect(plan([row({ tmt: '1000' })], [current()]).changes[0].bigChange).toBe(
      true,
    );
  });

  it('never flags a price that had no manat figure before', () => {
    const result = plan(
      [row({ usd: '110' })],
      [current({ priceInTmt: '0', displayPriceTmt: null })],
    );
    expect(result.changes[0].bigChange).toBe(false);
  });

  it('warns when the new price leaves an active sale above it', () => {
    const onSale = current({ salePriceTmt: '1800' });
    expect(plan([row({ tmt: '1700' })], [onSale]).changes[0].saleEnds).toBe(
      true,
    );
    expect(plan([row({ tmt: '1900' })], [onSale]).changes[0].saleEnds).toBe(
      false,
    );
    expect(plan([row({ tmt: '1700' })], [current()]).changes[0].saleEnds).toBe(
      false,
    );
  });

  it('refuses an upload with more changes than the cap', () => {
    const prices = Array.from({ length: MAX_PRICE_SHEET_CHANGES + 1 }, (_, i) =>
      current({ id: `p${i}` }),
    );
    const result = plan(
      prices.map((price, i) => row({ row: i + 2, id: price.id, usd: '200' })),
      prices,
    );
    expect(result.errors).toContainEqual({ row: 0, code: 'tooManyChanges' });
  });
});

describe('priceSheetRowLimitError', () => {
  it('lets a sheet up to the row cap through', () => {
    expect(priceSheetRowLimitError(MAX_PRICE_SHEET_ROWS)).toBeUndefined();
  });

  it('names the cap for a sheet over it', () => {
    expect(priceSheetRowLimitError(MAX_PRICE_SHEET_ROWS + 1)).toEqual({
      row: 0,
      code: 'tooManyRows',
      value: String(MAX_PRICE_SHEET_ROWS),
    });
  });
});
