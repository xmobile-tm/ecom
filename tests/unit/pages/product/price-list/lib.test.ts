import { describe, expect, it } from 'vitest';

import type { ExtendedCategory } from '@/pages/lib/types';
import { parsePriceSheet } from '@/pages/admin/prices/bulkUpload/priceSheet';
import { collectBrandPriceIds } from '@/pages/admin/prices/priceList/brandPrices';
import {
  buildBrandPriceSections,
  buildPriceListBlob,
  buildPriceSections,
  cascadeCategorySelection,
  defaultBrandPriceListFileName,
  defaultPriceListFileName,
  priceListFileName,
  PRICE_ID_COLUMN,
  PRICE_ID_HEADER,
  PRICE_LIST_SHEET_NAME,
  PRICE_SALE_COLUMN,
  PRICE_SALE_HEADER,
  toggleAllBrands,
  toggleAllCategories,
} from '@/pages/admin/prices/priceList/lib';
import type { Prices } from '@prisma/client';

const price = (over: Partial<Prices> = {}): Prices =>
  ({
    id: 'pr1',
    name: '128gb 8gb ram',
    price: '100',
    priceInTmt: '1960',
    categoryId: 'phones',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  }) as Prices;

const category = (
  id: string,
  successorCategories: ExtendedCategory[] = [],
): ExtendedCategory =>
  ({
    id,
    slug: id,
    name: `tk:${id}`,
    successorCategories,
  }) as unknown as ExtendedCategory;

// phones > iphone, plus a sibling tablets
const tree: ExtendedCategory[] = [
  category('phones', [category('iphone')]),
  category('tablets'),
];

// phones > (iphone > iphone15, samsung), plus a sibling tablets
const deepTree: ExtendedCategory[] = [
  category('phones', [
    category('iphone', [category('iphone15')]),
    category('samsung'),
  ]),
  category('tablets'),
];

const readSheet = async (blob: Blob) => {
  const ExcelJS = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await blob.arrayBuffer());
  return workbook.getWorksheet(PRICE_LIST_SHEET_NAME)!;
};

describe('buildPriceSections', () => {
  it('puts a subcategory price in the selected parent section', () => {
    const sections = buildPriceSections(
      [price({ id: 'a', categoryId: 'iphone' })],
      tree,
      ['phones'],
      'tk',
    );

    expect(sections).toHaveLength(1);
    expect(sections[0].sectionId).toBe('phones');
    expect(sections[0].prices.map((p) => p.id)).toEqual(['a']);
  });

  it('lists a price once, under the deepest selected category', () => {
    const sections = buildPriceSections(
      [price({ id: 'a', categoryId: 'iphone' })],
      tree,
      ['phones', 'iphone'],
      'tk',
    );

    expect(sections.map((s) => s.sectionId)).toEqual(['iphone']);
    expect(sections[0].prices.map((p) => p.id)).toEqual(['a']);
  });

  it('sorts prices by name within a section', () => {
    const sections = buildPriceSections(
      [
        price({ id: 'b', name: '256gb 12gb ram' }),
        price({ id: 'a', name: '128gb 8gb ram' }),
      ],
      tree,
      ['phones'],
      'tk',
    );

    expect(sections[0].prices.map((p) => p.name)).toEqual([
      '128gb 8gb ram',
      '256gb 12gb ram',
    ]);
  });

  it('orders sections by the category tree, not by selection order', () => {
    const sections = buildPriceSections(
      [
        price({ id: 'a', categoryId: 'tablets' }),
        price({ id: 'b', categoryId: 'phones' }),
      ],
      tree,
      ['tablets', 'phones'],
      'tk',
    );

    expect(sections.map((s) => s.sectionId)).toEqual(['phones', 'tablets']);
  });

  it('drops a selected category that has no prices', () => {
    const sections = buildPriceSections(
      [price({ categoryId: 'phones' })],
      tree,
      ['phones', 'tablets'],
      'tk',
    );

    expect(sections.map((s) => s.sectionId)).toEqual(['phones']);
  });

  it('excludes prices with no category of their own', () => {
    const sections = buildPriceSections(
      [price({ id: 'a', categoryId: null })],
      tree,
      ['phones'],
      'tk',
    );

    expect(sections).toEqual([]);
  });

  it('carries the ancestor path so same-named subcategories can be told apart', () => {
    const sections = buildPriceSections(
      [price({ categoryId: 'iphone' })],
      tree,
      ['iphone'],
      'tk',
    );

    expect(sections[0].sectionPath).toEqual(['tk:phones', 'tk:iphone']);
  });

  it('localizes the section name from the category name', () => {
    const sections = buildPriceSections(
      [price({ categoryId: 'phones' })],
      [
        {
          ...category('phones'),
          name: '{"tk":"Telefonlar","en":"Phones"}',
        } as ExtendedCategory,
      ],
      ['phones'],
      'en',
    );

    expect(sections[0].sectionName).toBe('Phones');
  });
});

describe('cascadeCategorySelection', () => {
  it('selects the whole subtree when a parent is picked', () => {
    expect(cascadeCategorySelection(deepTree, [], ['phones'])).toEqual([
      'phones',
      'iphone',
      'iphone15',
      'samsung',
    ]);
  });

  it('keeps the parent selected when one child is unpicked', () => {
    const all = ['phones', 'iphone', 'iphone15', 'samsung'];

    expect(
      cascadeCategorySelection(
        deepTree,
        all,
        all.filter((id) => id !== 'iphone'),
      ),
    ).toEqual(['phones', 'samsung']);
  });

  it('clears the subtree when the parent is unpicked', () => {
    const all = ['phones', 'iphone', 'iphone15', 'samsung', 'tablets'];

    expect(
      cascadeCategorySelection(
        deepTree,
        all,
        all.filter((id) => id !== 'phones'),
      ),
    ).toEqual(['tablets']);
  });

  it('picks a child without picking its parent', () => {
    expect(cascadeCategorySelection(deepTree, [], ['iphone'])).toEqual([
      'iphone',
      'iphone15',
    ]);
  });

  it('orders the selection by the category tree', () => {
    expect(
      cascadeCategorySelection(deepTree, ['tablets'], ['tablets', 'samsung']),
    ).toEqual(['samsung', 'tablets']);
  });
});

describe('toggleAllCategories', () => {
  const everyId = ['phones', 'iphone', 'iphone15', 'samsung', 'tablets'];

  it('selects every category when none are selected', () => {
    expect(toggleAllCategories(deepTree, [])).toEqual(everyId);
  });

  it('selects the rest when only some are selected', () => {
    expect(toggleAllCategories(deepTree, ['tablets'])).toEqual(everyId);
  });

  it('clears the selection when every category is already selected', () => {
    expect(toggleAllCategories(deepTree, everyId)).toEqual([]);
  });
});

describe('defaultPriceListFileName', () => {
  const date = new Date(2026, 7, 15);

  it('names the file after the picked parent, not its cascaded children', () => {
    expect(
      defaultPriceListFileName(
        deepTree,
        ['phones', 'iphone', 'iphone15', 'samsung'],
        'tk',
        date,
      ),
    ).toBe('tk:phones 15-08-2026');
  });

  it('joins every independently picked category', () => {
    expect(
      defaultPriceListFileName(deepTree, ['phones', 'tablets'], 'tk', date),
    ).toBe('tk:phones, tk:tablets 15-08-2026');
  });

  it('names a child picked without its parent', () => {
    expect(
      defaultPriceListFileName(deepTree, ['iphone', 'iphone15'], 'tk', date),
    ).toBe('tk:iphone 15-08-2026');
  });

  it('falls back to a generic name when nothing is picked', () => {
    expect(defaultPriceListFileName(deepTree, [], 'tk', date)).toBe(
      'prices 15-08-2026',
    );
  });
});

describe('priceListFileName', () => {
  it('appends the workbook extension', () => {
    expect(priceListFileName('tk:phones 15-08-2026')).toBe(
      'tk-phones 15-08-2026.xlsx',
    );
  });

  it('keeps an extension the user typed', () => {
    expect(priceListFileName('price list.xlsx')).toBe('price list.xlsx');
  });

  it('replaces characters a file name cannot hold', () => {
    expect(priceListFileName('phones/tablets')).toBe('phones-tablets.xlsx');
  });

  it('falls back when the name is blanked out', () => {
    expect(priceListFileName('   ')).toBe('prices.xlsx');
  });
});

describe('buildPriceListBlob', () => {
  const sections = () =>
    buildPriceSections([price({ id: 'a' })], tree, ['phones'], 'tk');

  const sectionsFor = (over: Partial<Prices>) =>
    buildPriceSections([price({ id: 'a', ...over })], tree, ['phones'], 'tk');

  // The sheet is the exact-conversion view an admin reconciles against; the
  // rounded figure the storefront quotes is not part of it.
  it('writes the old price as the exact manat figure times five', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(
        sectionsFor({ priceInTmt: '1283', displayPriceTmt: '1350' }),
      ),
    );

    expect(sheet.getCell('F1').value).toBe('TKM');
    expect(sheet.getCell('C3').value).toBe(1283);
    expect(sheet.getCell('F3').value).toBe(6415);
    expect(sheet.getCell('H3').value).toBe(null);
  });

  it('quotes a running sale, but keeps the regular price for upload', async () => {
    const onSale = sectionsFor({
      priceInTmt: '1960',
      displayPriceTmt: '1960',
      salePriceTmt: '1500',
    });
    const rates = [{ id: 1, name: 'Manat', rate: 19.6, isDefault: true }];

    const list = await readSheet(await buildPriceListBlob(onSale, rates));
    const upload = await readSheet(
      await buildPriceListBlob(onSale, rates, 'PRICES', { editable: true }),
    );

    expect(list.getCell('C3').value).toBe(1500);
    expect(list.getCell('F3').value).toMatchObject({ result: 7500 });
    expect(upload.getCell('C3').value).toMatchObject({ result: 1960 });
  });

  // A legacy row whose manat figure was never a number is passed through as the
  // text it holds rather than becoming NaN.
  it('passes a non-numeric stored manat figure through as text', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(sectionsFor({ priceInTmt: 'call us' })),
    );

    expect(sheet.getCell('C3').value).toBe('call us');
    expect(sheet.getCell('F3').value).toBe(null);
  });

  it('lays out a title bar, a category row, then numbered price rows', async () => {
    const sheet = await readSheet(await buildPriceListBlob(sections()));

    expect(sheet.getCell('A1').value).toBe('PRICES');
    expect(sheet.getCell('C1').value).toBe('MANAT');
    expect(sheet.getCell('B2').value).toBe('tk:phones');
    expect(sheet.getCell('A3').value).toBe(1);
    expect(sheet.getCell('B3').value).toBe('128gb 8gb ram');
    expect(sheet.getCell('C3').value).toBe(1960);
  });

  describe('with dollar rates', () => {
    const rates = [
      { id: 1, name: 'Manat', rate: 19.6, isDefault: true },
      { id: 2, name: 'Cash', rate: 20, isDefault: false },
    ];

    it('lists every rate in a table beside the list', async () => {
      const sheet = await readSheet(
        await buildPriceListBlob(sections(), rates),
      );

      expect(sheet.getCell('J2').value).toBe('Manat (default)');
      expect(sheet.getCell('K2').value).toBe(19.6);
      expect(sheet.getCell('J3').value).toBe('Cash');
      expect(sheet.getCell('K3').value).toBe(20);
    });

    it('derives manat and old price by formula from the price rate', async () => {
      const sheet = await readSheet(
        await buildPriceListBlob(
          sectionsFor({ price: '50', dollarRateId: 2 } as Partial<Prices>),
          rates,
        ),
      );

      expect(sheet.getCell('H3').value).toMatchObject({ formula: '$K$3' });
      expect(sheet.getCell('C3').value).toMatchObject({
        formula: 'ROUNDUP(D3*H3,0)',
        result: 1000,
      });
      expect(sheet.getCell('F3').value).toMatchObject({
        formula: 'C3*5',
        result: 5000,
      });
    });

    it('prices an unassigned price at the default rate', async () => {
      const sheet = await readSheet(
        await buildPriceListBlob(
          sectionsFor({ dollarRateId: null } as Partial<Prices>),
          rates,
        ),
      );

      expect(sheet.getCell('H3').value).toMatchObject({ formula: '$K$2' });
    });
  });

  it('freezes the title row', async () => {
    const sheet = await readSheet(await buildPriceListBlob(sections()));

    expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
  });

  it('uses the given title for A1', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(sections(), [], 'ЦЕНЫ'),
    );

    expect(sheet.getCell('A1').value).toBe('ЦЕНЫ');
  });

  it('doubles the row height when a long category path needs a second line', async () => {
    const long = buildPriceSections(
      [price({ id: 'a', categoryId: 'Power Bank' })],
      [category('Chargers & Power Supplies', [category('Power Bank')])],
      ['Power Bank'],
      'tk',
    );
    const sheet = await readSheet(await buildPriceListBlob(long));
    const short = await readSheet(await buildPriceListBlob(sections()));

    expect(sheet.getCell('B2').value).toBe(
      'tk:Chargers & Power Supplies > tk:Power Bank',
    );
    expect(sheet.getRow(2).height).toBe(2 * (short.getRow(2).height ?? 0));
  });

  it('doubles a product row when its name is too long for one line', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(
        sectionsFor({ name: 'Samsung Galaxy A17 6/128 Black Edition Global' }),
      ),
    );
    const short = await readSheet(await buildPriceListBlob(sections()));

    expect(sheet.getRow(3).height).toBe(2 * (short.getRow(3).height ?? 0));
  });

  it('writes the USD price in its own column between manat and old price', async () => {
    const sheet = await readSheet(await buildPriceListBlob(sections()));

    expect(sheet.getCell('D1').value).toBe('USD');
    expect(sheet.getCell('D3').value).toBe(100);
  });

  it('puts consecutive sections back to back and restarts the numbering', async () => {
    const multi = buildPriceSections(
      [
        price({ id: 'a', categoryId: 'phones' }),
        price({ id: 'b', categoryId: 'tablets', name: 'wifi 64gb' }),
      ],
      tree,
      ['phones', 'tablets'],
      'tk',
    );
    const sheet = await readSheet(await buildPriceListBlob(multi));

    expect(sheet.getCell('B4').value).toBe('tk:tablets');
    expect(sheet.getCell('A5').value).toBe(1);
    expect(sheet.getCell('C5').value).toBe(1960);
  });

  it('banners a subcategory with its parent, not by its own name alone', async () => {
    const nested = buildPriceSections(
      [price({ categoryId: 'iphone' })],
      tree,
      ['iphone'],
      'tk',
    );
    const sheet = await readSheet(await buildPriceListBlob(nested));

    expect(sheet.getCell('B2').value).toBe('tk:phones > tk:iphone');
  });

  it('paints the category row yellow with red text, and keeps price rows plain', async () => {
    const sheet = await readSheet(await buildPriceListBlob(sections()));

    expect(sheet.getCell('B2').fill).toMatchObject({
      pattern: 'solid',
      fgColor: { argb: 'FFFFFF00' },
    });
    expect(sheet.getCell('B2').font?.color?.argb).toBe('FFFF0000');
    expect(sheet.getCell('B3').fill).toMatchObject({ pattern: 'none' });
    expect(sheet.getCell('B3').border?.left?.style).toBe('thin');
  });
});

const brands = [
  { id: 'apple', name: 'Apple' },
  { id: 'samsung', name: 'Samsung' },
];

describe('collectBrandPriceIds', () => {
  it('reads the price a product points at through its price field', () => {
    expect(
      collectBrandPriceIds([
        { brandId: 'apple', price: '[pr1]{100}', tags: [] },
      ]),
    ).toEqual({ apple: ['pr1'] });
  });

  it('reads a bare price id, the older product price format', () => {
    expect(
      collectBrandPriceIds([{ brandId: 'apple', price: 'pr1', tags: [] }]),
    ).toEqual({ apple: ['pr1'] });
  });

  it('reads the price each variant tag points at', () => {
    expect(
      collectBrandPriceIds([
        {
          brandId: 'apple',
          price: null,
          tags: ['128gb 8gb ram [pr1]{c1}', '256gb 12gb ram [pr2]{c2}'],
        },
      ]),
    ).toEqual({ apple: ['pr1', 'pr2'] });
  });

  it('lists a price once per brand even when several products share it', () => {
    expect(
      collectBrandPriceIds([
        { brandId: 'apple', price: '[pr1]{100}', tags: ['a [pr1]{c1}'] },
        { brandId: 'apple', price: '[pr1]{100}', tags: [] },
      ]),
    ).toEqual({ apple: ['pr1'] });
  });

  it('keeps a shared price under each brand that references it', () => {
    expect(
      collectBrandPriceIds([
        { brandId: 'apple', price: '[pr1]{100}', tags: [] },
        { brandId: 'samsung', price: '[pr1]{100}', tags: [] },
      ]),
    ).toEqual({ apple: ['pr1'], samsung: ['pr1'] });
  });

  it('ignores products that have no brand', () => {
    expect(
      collectBrandPriceIds([{ brandId: null, price: '[pr1]{100}', tags: [] }]),
    ).toEqual({});
  });

  it('ignores a product that references no price at all', () => {
    expect(
      collectBrandPriceIds([
        { brandId: 'apple', price: null, tags: ['128gb'] },
      ]),
    ).toEqual({});
  });
});

describe('toggleAllBrands', () => {
  it('selects every brand when none are selected', () => {
    expect(toggleAllBrands(brands, [])).toEqual(['apple', 'samsung']);
  });

  it('selects the rest when only some are selected', () => {
    expect(toggleAllBrands(brands, ['samsung'])).toEqual(['apple', 'samsung']);
  });

  it('clears the selection when every brand is already selected', () => {
    expect(toggleAllBrands(brands, ['apple', 'samsung'])).toEqual([]);
  });
});

describe('buildBrandPriceSections', () => {
  const brandPrices = { apple: ['a'], samsung: ['b'] };

  it('groups the prices a brand references into its own section', () => {
    const sections = buildBrandPriceSections(
      [price({ id: 'a' }), price({ id: 'b' })],
      brands,
      ['apple'],
      brandPrices,
    );

    expect(sections).toHaveLength(1);
    expect(sections[0].sectionId).toBe('apple');
    expect(sections[0].prices.map((p) => p.id)).toEqual(['a']);
  });

  it('banners a brand section with the brand name alone', () => {
    const sections = buildBrandPriceSections(
      [price({ id: 'a' })],
      brands,
      ['apple'],
      brandPrices,
    );

    expect(sections[0].sectionName).toBe('Apple');
    expect(sections[0].sectionPath).toEqual(['Apple']);
  });

  it('orders sections by the brand list, not by selection order', () => {
    const sections = buildBrandPriceSections(
      [price({ id: 'a' }), price({ id: 'b' })],
      brands,
      ['samsung', 'apple'],
      brandPrices,
    );

    expect(sections.map((s) => s.sectionId)).toEqual(['apple', 'samsung']);
  });

  it('sorts prices by name within a section', () => {
    const sections = buildBrandPriceSections(
      [
        price({ id: 'b', name: '256gb 12gb ram' }),
        price({ id: 'a', name: '128gb 8gb ram' }),
      ],
      brands,
      ['apple'],
      { apple: ['a', 'b'] },
    );

    expect(sections[0].prices.map((p) => p.name)).toEqual([
      '128gb 8gb ram',
      '256gb 12gb ram',
    ]);
  });

  it('drops a selected brand that references no price', () => {
    const sections = buildBrandPriceSections(
      [price({ id: 'a' })],
      brands,
      ['apple', 'samsung'],
      { apple: ['a'] },
    );

    expect(sections.map((s) => s.sectionId)).toEqual(['apple']);
  });

  // Brands do not nest, so there is no deepest owner to break the tie the way
  // overlapping categories do: a price both brands sell belongs to both.
  it('repeats a shared price under every selected brand that references it', () => {
    const sections = buildBrandPriceSections(
      [price({ id: 'a' })],
      brands,
      ['apple', 'samsung'],
      { apple: ['a'], samsung: ['a'] },
    );

    expect(sections.map((s) => s.prices.map((p) => p.id))).toEqual([
      ['a'],
      ['a'],
    ]);
  });

  it('lists a shared price only under the first brand for the upload sheet', () => {
    const sections = buildBrandPriceSections(
      [price({ id: 'a' }), price({ id: 'b' })],
      brands,
      ['apple', 'samsung'],
      { apple: ['a'], samsung: ['a', 'b'] },
      { uniquePrices: true },
    );

    expect(
      sections.map((s) => [s.sectionId, s.prices.map((p) => p.id)]),
    ).toEqual([
      ['apple', ['a']],
      ['samsung', ['b']],
    ]);
  });

  it('drops a brand whose only prices are listed under an earlier brand', () => {
    const sections = buildBrandPriceSections(
      [price({ id: 'a' })],
      brands,
      ['apple', 'samsung'],
      { apple: ['a'], samsung: ['a'] },
      { uniquePrices: true },
    );

    expect(sections.map((s) => s.sectionId)).toEqual(['apple']);
  });

  it('excludes a price no branded product references', () => {
    const sections = buildBrandPriceSections(
      [price({ id: 'a' }), price({ id: 'orphan' })],
      brands,
      ['apple'],
      brandPrices,
    );

    expect(sections[0].prices.map((p) => p.id)).toEqual(['a']);
  });

  it('ignores a referenced price id that no longer exists', () => {
    const sections = buildBrandPriceSections(
      [price({ id: 'a' })],
      brands,
      ['apple'],
      { apple: ['a', 'deleted'] },
    );

    expect(sections[0].prices.map((p) => p.id)).toEqual(['a']);
  });
});

describe('defaultBrandPriceListFileName', () => {
  const date = new Date(2026, 7, 15);

  it('names the file after the picked brand', () => {
    expect(defaultBrandPriceListFileName(brands, ['apple'], date)).toBe(
      'Apple 15-08-2026',
    );
  });

  it('joins the picked brands in brand-list order', () => {
    expect(
      defaultBrandPriceListFileName(brands, ['samsung', 'apple'], date),
    ).toBe('Apple, Samsung 15-08-2026');
  });

  it('falls back to a generic name when nothing is picked', () => {
    expect(defaultBrandPriceListFileName(brands, [], date)).toBe(
      'prices 15-08-2026',
    );
  });
});

// Prices are converted at whichever rate each one is filed under, so a single
// rate cell would misstate most of the sheet. The stored manat figure is
// written as a plain number and the rate row is gone, which moves the first
// section up to row 1.
describe('buildPriceListBlob without a rate row', () => {
  const sections = () =>
    buildPriceSections([price({ id: 'a' })], tree, ['phones'], 'tk');

  it('leads with the title bar and the category row, not a rate', async () => {
    const sheet = await readSheet(await buildPriceListBlob(sections()));

    expect(sheet.getCell('A1').value).toBe('PRICES');
    expect(sheet.getCell('B2').value).toBe('tk:phones');
  });

  it('writes the stored manat figure as a plain number', async () => {
    const sheet = await readSheet(await buildPriceListBlob(sections()));

    expect(sheet.getCell('C3').value).toBe(1960);
  });
});

describe('sold-out prices', () => {
  const soldOut = price({ id: 'gone', outOfStockAt: new Date() });

  it('are left out of the price list by default', () => {
    expect(buildPriceSections([soldOut], tree, ['phones'], 'tk')).toEqual([]);
  });

  it('are kept when the editable sheet asks for them', () => {
    const sections = buildPriceSections([soldOut], tree, ['phones'], 'tk', {
      includeOutOfStock: true,
    });
    expect(sections[0].prices.map((p) => p.id)).toEqual(['gone']);
  });

  it('are kept in brand mode too when asked', () => {
    const oneBrand = [{ id: 'b1', name: 'Apple' }];
    const map = { b1: ['gone'] };
    expect(buildBrandPriceSections([soldOut], oneBrand, ['b1'], map)).toEqual(
      [],
    );
    expect(
      buildBrandPriceSections([soldOut], oneBrand, ['b1'], map, {
        includeOutOfStock: true,
      })[0].prices,
    ).toHaveLength(1);
  });
});

describe('buildPriceListBlob in editable mode', () => {
  const rates = [{ id: 1, name: 'Manat', rate: 19.6, isDefault: true }];
  const sectionsFor = (prices: Prices[]) =>
    buildPriceSections(prices, tree, ['phones'], 'tk', {
      includeOutOfStock: true,
    });

  it('adds no ID column to the plain price list', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(sectionsFor([price()]), rates),
    );
    expect(sheet.getCell(1, PRICE_ID_COLUMN).value).toBe(null);
  });

  it('writes each price id into a hidden ID column', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(sectionsFor([price()]), rates, 'PRICES', {
        editable: true,
      }),
    );
    expect(sheet.getCell(1, PRICE_ID_COLUMN).value).toBe(PRICE_ID_HEADER);
    expect(sheet.getCell(2, PRICE_ID_COLUMN).value).toBe(null);
    expect(sheet.getCell(3, PRICE_ID_COLUMN).value).toBe('pr1');
    expect(sheet.getColumn(PRICE_ID_COLUMN).hidden).toBe(true);
  });

  it('unlocks only the manat and USD cells of price rows', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(sectionsFor([price()]), rates, 'PRICES', {
        editable: true,
      }),
    );
    const locked = (address: string) =>
      sheet.getCell(address).protection?.locked !== false;
    expect(locked('C3')).toBe(false);
    expect(locked('D3')).toBe(false);
    ['B3', 'F3', 'H3', 'K2', 'C2', 'M3'].forEach((address) =>
      expect(locked(address)).toBe(true),
    );
    // ExcelJS reads sheetProtection back off the file but does not declare it.
    const { sheetProtection } = sheet as typeof sheet & {
      sheetProtection?: Record<string, boolean>;
    };
    expect(sheetProtection?.sheet).toBe(true);
    expect(sheetProtection?.sort).not.toBe(true);
    expect(sheetProtection?.insertRows).not.toBe(true);
  });

  it('writes a hand-pinned manat figure as a literal, not the formula', async () => {
    // 100 x 19.6 = 1960; a stored 1999 was typed by hand.
    const sheet = await readSheet(
      await buildPriceListBlob(
        sectionsFor([price({ priceInTmt: '1999' })]),
        rates,
        'PRICES',
        { editable: true },
      ),
    );
    expect(sheet.getCell('C3').value).toBe(1999);
    expect(sheet.getCell('F3').value).toMatchObject({ formula: 'C3*5' });
  });

  it('keeps the formula for a price that matches its rate', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(sectionsFor([price()]), rates, 'PRICES', {
        editable: true,
      }),
    );
    expect(sheet.getCell('C3').value).toMatchObject({
      formula: 'ROUNDUP(D3*H3,0)',
    });
  });

  it('greys out a sold-out row and labels it', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(
        sectionsFor([price({ outOfStockAt: new Date() })]),
        rates,
        'PRICES',
        { editable: true, soldOutLabel: 'sold out' },
      ),
    );
    expect(sheet.getCell('B3').value).toBe('128gb 8gb ram (sold out)');
    expect(sheet.getCell('B3').font.color?.argb).toBe('FF808080');
  });
});

describe('buildPriceListBlob with columns and withIds', () => {
  const rates = [
    { id: 1, name: 'Manat', rate: 19.6, isDefault: true },
    { id: 2, name: 'Cash', rate: 20, isDefault: false },
  ];
  const allColumns = {
    manat: true,
    usd: true,
    oldManat: true,
    rate: true,
    rateTable: true,
  };
  const sectionsFor = (prices: Prices[]) =>
    buildPriceSections(prices, tree, ['phones'], 'tk', {
      includeOutOfStock: true,
    });

  it('omits and hides usd when unchecked and writes manat literally', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(sectionsFor([price()]), rates, 'PRICES', {
        columns: { ...allColumns, usd: false },
      }),
    );

    expect(sheet.getColumn(4).hidden).toBe(true);
    expect(sheet.getCell('D1').value).toBe(null);
    expect(sheet.getCell('D3').value).toBe(null);
    expect(sheet.getCell('C3').value).toBe(1960);
    expect(sheet.getCell('F3').value).toMatchObject({
      formula: 'C3*5',
      result: 9800,
    });
  });

  it('writes manat as a literal and omits ids without rate column and table', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(
        sectionsFor([
          price({
            price: '50',
            priceInTmt: '1000',
            dollarRateId: 2,
          } as Partial<Prices>),
        ]),
        rates,
        'PRICES',
        {
          columns: { ...allColumns, rate: false, rateTable: false },
          withIds: true,
        },
      ),
    );

    expect(sheet.getColumn(8).hidden).toBe(true);
    expect(sheet.getColumn(10).hidden).toBe(true);
    expect(sheet.getColumn(11).hidden).toBe(true);
    expect(sheet.getCell('H1').value).toBe(null);
    expect(sheet.getCell('H3').value).toBe(null);
    expect(sheet.getCell('J1').value).toBe(null);
    expect(sheet.getCell('K2').value).toBe(null);
    expect(sheet.getCell('C3').value).toBe(1000);
    expect(sheet.getCell(1, PRICE_ID_COLUMN).value).toBe(null);
    expect(sheet.getCell(3, PRICE_ID_COLUMN).value).toBe(null);
  });

  it('references the rate table cell directly when the rate column is omitted', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(
        sectionsFor([
          price({ price: '50', dollarRateId: 2 } as Partial<Prices>),
        ]),
        rates,
        'PRICES',
        {
          columns: { ...allColumns, rate: false },
        },
      ),
    );

    expect(sheet.getColumn(8).hidden).toBe(true);
    expect(sheet.getCell('H1').value).toBe(null);
    expect(sheet.getCell('H3').value).toBe(null);
    expect(sheet.getCell('C3').value).toMatchObject({
      formula: 'ROUNDUP(D3*$K$3,0)',
      result: 1000,
    });
  });

  it('writes a literal rate in the rate column when the rate table is omitted', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(sectionsFor([price()]), rates, 'PRICES', {
        columns: { ...allColumns, rateTable: false },
      }),
    );

    expect(sheet.getColumn(10).hidden).toBe(true);
    expect(sheet.getColumn(11).hidden).toBe(true);
    expect(sheet.getCell('J1').value).toBe(null);
    expect(sheet.getCell('K2').value).toBe(null);
    expect(sheet.getCell('H3').value).toBe(19.6);
    expect(sheet.getCell('C3').value).toMatchObject({
      formula: 'ROUNDUP(D3*H3,0)',
      result: 1960,
    });
  });

  it('writes old manat as a literal when manat is omitted', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(sectionsFor([price()]), rates, 'PRICES', {
        columns: { ...allColumns, manat: false },
      }),
    );

    expect(sheet.getColumn(3).hidden).toBe(true);
    expect(sheet.getCell('C1').value).toBe(null);
    expect(sheet.getCell('C3').value).toBe(null);
    expect(sheet.getCell('F3').value).toBe(9800);
  });

  it('ignores withIds when manat or usd is omitted', async () => {
    const noManat = await readSheet(
      await buildPriceListBlob(sectionsFor([price()]), rates, 'PRICES', {
        columns: { ...allColumns, manat: false },
        withIds: true,
      }),
    );
    expect(noManat.getCell(1, PRICE_ID_COLUMN).value).toBe(null);
    expect(noManat.getCell(3, PRICE_ID_COLUMN).value).toBe(null);

    const noUsd = await readSheet(
      await buildPriceListBlob(sectionsFor([price()]), rates, 'PRICES', {
        columns: { ...allColumns, usd: false },
        withIds: true,
      }),
    );
    expect(noUsd.getCell(1, PRICE_ID_COLUMN).value).toBe(null);
    expect(noUsd.getCell(3, PRICE_ID_COLUMN).value).toBe(null);
  });

  it('writes hidden ids and preserves pinned manat through parsePriceSheet without protection', async () => {
    const blob = await buildPriceListBlob(
      sectionsFor([
        price({
          id: 'pinned',
          name: 'A pinned',
          price: '100',
          priceInTmt: '1999',
        }),
        price({
          id: 'derived',
          name: 'B derived',
          price: '100',
          priceInTmt: '1960',
        }),
      ]),
      rates,
      'PRICES',
      {
        columns: {
          ...allColumns,
          oldManat: false,
          rate: false,
        },
        withIds: true,
      },
    );

    const sheet = await readSheet(blob);
    expect(sheet.getCell(1, PRICE_ID_COLUMN).value).toBe(PRICE_ID_HEADER);
    expect(sheet.getColumn(PRICE_ID_COLUMN).hidden).toBe(true);
    expect(sheet.getCell('C3').protection?.locked).not.toBe(false);
    expect(sheet.getCell('D3').protection?.locked).not.toBe(false);
    const { sheetProtection } = sheet as typeof sheet & {
      sheetProtection?: Record<string, boolean>;
    };
    expect(sheetProtection?.sheet).not.toBe(true);

    const parsed = await parsePriceSheet(await blob.arrayBuffer());
    expect(parsed.rows).toEqual([
      { row: 3, id: 'pinned', usd: '100', tmt: '1999', section: 'tk:phones' },
      { row: 4, id: 'derived', usd: '100', tmt: '', section: 'tk:phones' },
    ]);
  });

  it('marks sold-out rows whenever soldOutLabel is given, even without editable', async () => {
    const sheet = await readSheet(
      await buildPriceListBlob(
        sectionsFor([price({ outOfStockAt: new Date() })]),
        rates,
        'PRICES',
        { withIds: true, soldOutLabel: 'sold out' },
      ),
    );
    expect(sheet.getCell('B3').value).toBe('128gb 8gb ram (sold out)');
    expect(sheet.getCell('B3').font.color?.argb).toBe('FF808080');
  });
});

describe('sale price round trip through buildPriceListBlob -> parsePriceSheet', () => {
  const rates = [{ id: 1, name: 'Manat', rate: 19.6, isDefault: true }];
  const sectionsFor = (prices: Prices[]) =>
    buildPriceSections(prices, tree, ['phones'], 'tk', {
      includeOutOfStock: true,
    });

  const editAndBuffer = async (
    blob: Blob,
    mutate: (sheet: import('exceljs').Worksheet) => void,
  ): Promise<ArrayBuffer> => {
    const ExcelJS = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await blob.arrayBuffer());
    mutate(workbook.getWorksheet(PRICE_LIST_SHEET_NAME)!);
    return (await workbook.xlsx.writeBuffer()) as ArrayBuffer;
  };

  it('writes a hidden sale marker column next to IDs only when ids and a sale are present', async () => {
    const onSale = sectionsFor([
      price({
        id: 's1',
        price: '100',
        priceInTmt: '1960',
        displayPriceTmt: '1960',
        salePriceTmt: '1500',
      }),
    ]);

    const withIdsSheet = await readSheet(
      await buildPriceListBlob(onSale, rates, 'PRICES', { withIds: true }),
    );
    expect(withIdsSheet.getCell('C3').value).toBe(1500);
    expect(withIdsSheet.getCell('D3').value).toBe(100);
    expect(withIdsSheet.getColumn(PRICE_SALE_COLUMN).hidden).toBe(true);
    expect(withIdsSheet.getCell(1, PRICE_SALE_COLUMN).value).toBe(
      PRICE_SALE_HEADER,
    );
    expect(withIdsSheet.getCell(3, PRICE_SALE_COLUMN).value).toEqual(
      expect.any(String),
    );

    const editableSheet = await readSheet(
      await buildPriceListBlob(onSale, rates, 'PRICES', { editable: true }),
    );
    expect(editableSheet.getCell('C3').value).toMatchObject({
      formula: 'ROUNDUP(D3*H3,0)',
      result: 1960,
    });
    expect(editableSheet.getCell(1, PRICE_SALE_COLUMN).value).toBe(null);
    expect(editableSheet.getCell(3, PRICE_SALE_COLUMN).value).toBe(null);

    const plainSheet = await readSheet(
      await buildPriceListBlob(onSale, rates, 'PRICES'),
    );
    expect(plainSheet.getCell('C3').value).toBe(1500);
    expect(plainSheet.getCell(1, PRICE_ID_COLUMN).value).toBe(null);
    expect(plainSheet.getCell(1, PRICE_SALE_COLUMN).value).toBe(null);
    expect(plainSheet.getCell(3, PRICE_SALE_COLUMN).value).toBe(null);
  });

  it('round-trips a sale row whose regular price is a formula (untouched, manat edited, USD edited)', async () => {
    const regularPrice = price({
      id: 'formula-row',
      price: '100',
      priceInTmt: '1960',
      displayPriceTmt: '1960',
      salePriceTmt: null,
    });
    const salePrice = { ...regularPrice, salePriceTmt: '1500' };

    const saleBlob = await buildPriceListBlob(
      sectionsFor([salePrice]),
      rates,
      'PRICES',
      { withIds: true },
    );
    const regularBlob = await buildPriceListBlob(
      sectionsFor([regularPrice]),
      rates,
      'PRICES',
      { withIds: true },
    );

    // Untouched: sale row restores regular formula semantics (tmt: '').
    const untouchedSale = await parsePriceSheet(await saleBlob.arrayBuffer());
    const untouchedRegular = await parsePriceSheet(
      await regularBlob.arrayBuffer(),
    );
    expect(untouchedSale.rows).toEqual([
      {
        row: 3,
        id: 'formula-row',
        usd: '100',
        tmt: '',
        section: 'tk:phones',
      },
    ]);
    expect(untouchedSale.rows).toEqual(untouchedRegular.rows);

    // Numerically equivalent sale text ('1500.00') still counts as untouched.
    const sameNumericSale = await parsePriceSheet(
      await editAndBuffer(saleBlob, (sheet) => {
        sheet.getCell('C3').value = '1500.00';
      }),
    );
    expect(sameNumericSale.rows[0].tmt).toBe('');

    // Manat edited: returns the typed manat figure.
    const manatEdited = await parsePriceSheet(
      await editAndBuffer(saleBlob, (sheet) => {
        sheet.getCell('C3').value = 1800;
      }),
    );
    expect(manatEdited.rows).toEqual([
      {
        row: 3,
        id: 'formula-row',
        usd: '100',
        tmt: '1800',
        section: 'tk:phones',
      },
    ]);

    // USD edited only: yields the exact same ParsedPriceRow as on a non-sale row.
    const usdEditedSale = await parsePriceSheet(
      await editAndBuffer(saleBlob, (sheet) => {
        sheet.getCell('D3').value = 120;
      }),
    );
    const usdEditedRegular = await parsePriceSheet(
      await editAndBuffer(regularBlob, (sheet) => {
        sheet.getCell('D3').value = 120;
      }),
    );
    expect(usdEditedSale.rows).toEqual([
      {
        row: 3,
        id: 'formula-row',
        usd: '120',
        tmt: '',
        section: 'tk:phones',
      },
    ]);
    expect(usdEditedSale.rows).toEqual(usdEditedRegular.rows);
  });

  it('round-trips a sale row whose regular price is pinned (untouched, manat edited, USD edited)', async () => {
    const regularPrice = price({
      id: 'pinned-row',
      price: '100',
      priceInTmt: '1999',
      displayPriceTmt: '1999',
      salePriceTmt: null,
    });
    const salePrice = { ...regularPrice, salePriceTmt: '1500' };

    const saleBlob = await buildPriceListBlob(
      sectionsFor([salePrice]),
      rates,
      'PRICES',
      { withIds: true },
    );
    const regularBlob = await buildPriceListBlob(
      sectionsFor([regularPrice]),
      rates,
      'PRICES',
      { withIds: true },
    );

    // Untouched: restores the pinned regular figure.
    const untouchedSale = await parsePriceSheet(await saleBlob.arrayBuffer());
    const untouchedRegular = await parsePriceSheet(
      await regularBlob.arrayBuffer(),
    );
    expect(untouchedSale.rows).toEqual([
      {
        row: 3,
        id: 'pinned-row',
        usd: '100',
        tmt: '1999',
        section: 'tk:phones',
      },
    ]);
    expect(untouchedSale.rows).toEqual(untouchedRegular.rows);

    // Manat edited: returns the typed manat figure.
    const manatEdited = await parsePriceSheet(
      await editAndBuffer(saleBlob, (sheet) => {
        sheet.getCell('C3').value = 2100;
      }),
    );
    expect(manatEdited.rows).toEqual([
      {
        row: 3,
        id: 'pinned-row',
        usd: '100',
        tmt: '2100',
        section: 'tk:phones',
      },
    ]);

    // USD edited only: yields the exact same ParsedPriceRow as on a non-sale row.
    const usdEditedSale = await parsePriceSheet(
      await editAndBuffer(saleBlob, (sheet) => {
        sheet.getCell('D3').value = 120;
      }),
    );
    const usdEditedRegular = await parsePriceSheet(
      await editAndBuffer(regularBlob, (sheet) => {
        sheet.getCell('D3').value = 120;
      }),
    );
    expect(usdEditedSale.rows).toEqual([
      {
        row: 3,
        id: 'pinned-row',
        usd: '120',
        tmt: '1999',
        section: 'tk:phones',
      },
    ]);
    expect(usdEditedSale.rows).toEqual(usdEditedRegular.rows);
  });

  it('round-trips a sale row in the no-rate branch (untouched, manat edited, USD edited)', async () => {
    const regularPrice = price({
      id: 'no-rate-row',
      price: '100',
      priceInTmt: '1960',
      displayPriceTmt: '1960',
      salePriceTmt: null,
    });
    const salePrice = { ...regularPrice, salePriceTmt: '1500' };

    const saleBlob = await buildPriceListBlob(
      sectionsFor([salePrice]),
      [],
      'PRICES',
      { withIds: true },
    );
    const regularBlob = await buildPriceListBlob(
      sectionsFor([regularPrice]),
      [],
      'PRICES',
      { withIds: true },
    );

    // Untouched: restores stored regular priceInTmt.
    const untouchedSale = await parsePriceSheet(await saleBlob.arrayBuffer());
    const untouchedRegular = await parsePriceSheet(
      await regularBlob.arrayBuffer(),
    );
    expect(untouchedSale.rows).toEqual([
      {
        row: 3,
        id: 'no-rate-row',
        usd: '100',
        tmt: '1960',
        section: 'tk:phones',
      },
    ]);
    expect(untouchedSale.rows).toEqual(untouchedRegular.rows);

    // Manat edited: returns the typed manat figure.
    const manatEdited = await parsePriceSheet(
      await editAndBuffer(saleBlob, (sheet) => {
        sheet.getCell('C3').value = 1800;
      }),
    );
    expect(manatEdited.rows).toEqual([
      {
        row: 3,
        id: 'no-rate-row',
        usd: '100',
        tmt: '1800',
        section: 'tk:phones',
      },
    ]);

    // USD edited only: yields the exact same ParsedPriceRow as on a non-sale row.
    const usdEditedSale = await parsePriceSheet(
      await editAndBuffer(saleBlob, (sheet) => {
        sheet.getCell('D3').value = 120;
      }),
    );
    const usdEditedRegular = await parsePriceSheet(
      await editAndBuffer(regularBlob, (sheet) => {
        sheet.getCell('D3').value = 120;
      }),
    );
    expect(usdEditedSale.rows).toEqual([
      {
        row: 3,
        id: 'no-rate-row',
        usd: '120',
        tmt: '1960',
        section: 'tk:phones',
      },
    ]);
    expect(usdEditedSale.rows).toEqual(usdEditedRegular.rows);
  });

  it('round-trips a sale row with non-numeric USD (untouched, manat edited, USD edited)', async () => {
    const regularPrice = price({
      id: 'bad-usd-row',
      price: 'NaN',
      priceInTmt: '1960',
      displayPriceTmt: '1960',
      salePriceTmt: null,
    });
    const salePrice = { ...regularPrice, salePriceTmt: '1500' };

    const saleBlob = await buildPriceListBlob(
      sectionsFor([salePrice]),
      rates,
      'PRICES',
      { withIds: true },
    );
    const regularBlob = await buildPriceListBlob(
      sectionsFor([regularPrice]),
      rates,
      'PRICES',
      { withIds: true },
    );

    const untouchedSale = await parsePriceSheet(await saleBlob.arrayBuffer());
    const untouchedRegular = await parsePriceSheet(
      await regularBlob.arrayBuffer(),
    );
    expect(untouchedSale.rows).toEqual(untouchedRegular.rows);
    expect(untouchedSale.rows[0].tmt).toBe('1960');

    const manatEdited = await parsePriceSheet(
      await editAndBuffer(saleBlob, (sheet) => {
        sheet.getCell('C3').value = 1750;
      }),
    );
    expect(manatEdited.rows[0].tmt).toBe('1750');

    const usdEditedSale = await parsePriceSheet(
      await editAndBuffer(saleBlob, (sheet) => {
        sheet.getCell('D3').value = 120;
      }),
    );
    const usdEditedRegular = await parsePriceSheet(
      await editAndBuffer(regularBlob, (sheet) => {
        sheet.getCell('D3').value = 120;
      }),
    );
    expect(usdEditedSale.rows).toEqual(usdEditedRegular.rows);
  });

  it('parses older downloads without the sale marker column unchanged', async () => {
    const blob = await buildPriceListBlob(
      sectionsFor([
        price({
          id: 'legacy-row',
          price: '100',
          priceInTmt: '1960',
          displayPriceTmt: '1960',
          salePriceTmt: '1500',
        }),
      ]),
      rates,
      'PRICES',
      { withIds: true },
    );

    // Strip the sale column to simulate an older download without it.
    const olderBuffer = await editAndBuffer(blob, (sheet) => {
      sheet.getCell(1, PRICE_SALE_COLUMN).value = null;
      sheet.getCell(3, PRICE_SALE_COLUMN).value = null;
    });

    const parsed = await parsePriceSheet(olderBuffer);
    expect(parsed.rows).toEqual([
      {
        row: 3,
        id: 'legacy-row',
        usd: '100',
        tmt: '1500',
        section: 'tk:phones',
      },
    ]);
  });
});
