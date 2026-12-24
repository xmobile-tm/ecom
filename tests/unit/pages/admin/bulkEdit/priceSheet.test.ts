import { describe, expect, it } from 'vitest';

import type { ExtendedCategory } from '@/pages/lib/types';
import { planPriceSheet } from '@/lib/priceSheetPlan';
import { buildWorkbookBlob } from '@/pages/admin/bulkEdit/lib';
import {
  NOT_A_PRICE_SHEET,
  parsePriceSheet,
} from '@/pages/admin/prices/bulkUpload/priceSheet';
import {
  buildPriceListBlob,
  buildPriceSections,
  PRICE_LIST_SHEET_NAME,
} from '@/pages/admin/prices/priceList/lib';
import type { Prices } from '@prisma/client';

const RATES = [
  { id: 1, name: 'Manat', rate: 19.6, isDefault: true },
  { id: 2, name: 'Cash', rate: 20, isDefault: false },
];

const price = (over: Partial<Prices> = {}): Prices =>
  ({
    id: 'pr1',
    name: 'iPhone 15 128gb',
    price: '100',
    priceInTmt: '1960',
    displayPriceTmt: '1960',
    salePriceTmt: null,
    outOfStockAt: null,
    dollarRateId: null,
    categoryId: 'phones',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  }) as Prices;

const tree = [
  {
    id: 'phones',
    slug: 'phones',
    name: 'tk:Phones',
    successorCategories: [],
  },
] as unknown as ExtendedCategory[];

const PRICES = [
  price(),
  // Hand-pinned manat: 100 x 19.6 would be 1960.
  price({ id: 'pinned', name: 'Pinned', priceInTmt: '1999' }),
  price({ id: 'cash', name: 'Cash rate', dollarRateId: 2, priceInTmt: '2000' }),
  price({ id: 'gone', name: 'Sold out', outOfStockAt: new Date() }),
];

const editableBlob = () =>
  buildPriceListBlob(
    buildPriceSections(PRICES, tree, ['phones'], 'tk', {
      includeOutOfStock: true,
    }),
    RATES,
    'PRICES',
    { editable: true, soldOutLabel: 'sold out' },
  );

// Simulates an admin editing the downloaded file in Excel.
const edit = async (
  blob: Blob,
  change: (sheet: import('exceljs').Worksheet) => void,
): Promise<ArrayBuffer> => {
  const ExcelJS = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await blob.arrayBuffer());
  change(workbook.getWorksheet(PRICE_LIST_SHEET_NAME)!);
  return (await workbook.xlsx.writeBuffer()) as ArrayBuffer;
};

const rowOf = (sheet: import('exceljs').Worksheet, id: string): number => {
  let found = 0;
  sheet.eachRow((row, rowNumber) => {
    if (row.getCell(13).value === id) found = rowNumber;
  });
  return found;
};

describe('parsePriceSheet', () => {
  it('reads every price row with its id and the banner it sits under', async () => {
    const { rows } = await parsePriceSheet(
      await (await editableBlob()).arrayBuffer(),
    );
    expect(rows.map((row) => row.id).sort()).toEqual(
      ['cash', 'gone', 'pinned', 'pr1'].sort(),
    );
    rows.forEach((row) => expect(row.section).toBe('tk:Phones'));
  });

  it('reads an untouched formula as an empty manat cell', async () => {
    const { rows } = await parsePriceSheet(
      await (await editableBlob()).arrayBuffer(),
    );
    const plain = rows.find((row) => row.id === 'pr1')!;
    expect(plain.usd).toBe('100');
    expect(plain.tmt).toBe('');
    expect(rows.find((row) => row.id === 'pinned')!.tmt).toBe('1999');
  });

  it('plans no changes for a file uploaded untouched', async () => {
    const { rows } = await parsePriceSheet(
      await (await editableBlob()).arrayBuffer(),
    );
    const result = planPriceSheet(
      rows,
      new Map(PRICES.map((p) => [p.id, p])),
      RATES,
    );
    expect(result.errors).toEqual([]);
    expect(result.changes).toEqual([]);
    expect(result.unchangedCount).toBe(4);
  });

  // Filling the formula down makes Excel save the copies as shared formulas,
  // which ExcelJS reads back with `sharedFormula` and no `formula` key.
  it('reads a filled-down shared formula as an empty manat cell', async () => {
    let sharedId = '';
    const buffer = await edit(await editableBlob(), (sheet) => {
      const master = rowOf(sheet, 'cash');
      const copy = master + 1;
      sharedId = String(sheet.getCell(copy, 13).value);
      // ExcelJS writes the master with these keys but leaves them out of its
      // CellFormulaValue type.
      sheet.getCell(master, 3).value = {
        formula: `ROUNDUP(D${master}*H${master},0)`,
        result: 2000,
        shareType: 'shared',
        ref: `C${master}:C${copy}`,
      } as import('exceljs').CellFormulaValue;
      sheet.getCell(copy, 3).value = {
        sharedFormula: `C${master}`,
        result: 2145,
      };
    });
    const { rows } = await parsePriceSheet(buffer);
    expect(sharedId).not.toBe('');
    expect(rows.find((row) => row.id === sharedId)!.tmt).toBe('');
    expect(rows.find((row) => row.id === 'cash')!.tmt).toBe('');
  });

  it('reads a manat figure typed over the formula as a pin', async () => {
    const buffer = await edit(await editableBlob(), (sheet) => {
      sheet.getCell(rowOf(sheet, 'pr1'), 3).value = 2100;
    });
    const { rows } = await parsePriceSheet(buffer);
    expect(rows.find((row) => row.id === 'pr1')!.tmt).toBe('2100');
  });

  it('reads an edited USD figure', async () => {
    const buffer = await edit(await editableBlob(), (sheet) => {
      sheet.getCell(rowOf(sheet, 'cash'), 4).value = 110;
    });
    const { rows } = await parsePriceSheet(buffer);
    const result = planPriceSheet(
      rows,
      new Map(PRICES.map((p) => [p.id, p])),
      RATES,
    );
    expect(result.changes.map((change) => change.to)).toEqual([
      { usd: '110', tmt: '2200' },
    ]);
  });

  it('refuses the plain price-list download, which has no ids', async () => {
    const blob = await buildPriceListBlob(
      buildPriceSections(PRICES, tree, ['phones'], 'tk'),
      RATES,
    );
    await expect(parsePriceSheet(await blob.arrayBuffer())).rejects.toThrow(
      NOT_A_PRICE_SHEET,
    );
  });

  it('refuses the Products workbook', async () => {
    const blob = await buildWorkbookBlob({
      products: [],
      variants: [],
      rate: 19.6,
      categorySlugs: [],
      brands: [],
      priceCategories: [],
    });
    await expect(parsePriceSheet(await blob.arrayBuffer())).rejects.toThrow(
      NOT_A_PRICE_SHEET,
    );
  });
});
