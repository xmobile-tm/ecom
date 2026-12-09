import type { ExtendedCategory } from '@/pages/lib/types';
import { rateForPrice } from '@/lib/dollarRates';
import { tmtFromUsd } from '@/pages/lib/priceDisplay';
import { parseName } from '@/pages/lib/utils';
import { dayMonthYearFromDate } from '@/pages/procurement/lib/utils';
import { collectCategorySubtreeIds } from '@/pages/product/utils';
import { PATH_SEPARATOR } from '@/pages/product/xlsxBanner';
import type { Prices } from '@prisma/client';
import * as ExcelJS from 'exceljs';

export const PRICE_LIST_SHEET_NAME = 'Prices';

// Manat only: the USD figure is left out. TMT is the exact conversion. The
// rounded figure the storefront quotes is deliberately absent: this sheet is
// the price an admin reconciles against. "Köne pul" (old price) is the stored
// manat figure times five, unrounded.
const SHEET_TITLE = 'Telefon bahalary';
const TMT_HEADER = 'MANAT';
const USD_HEADER = 'USD';
const RATE_HEADER = 'Kurs';
const RATE_NAME_HEADER = 'Kurs ady';
const OLD_MANAT_HEADER = 'Köne pul';

const OLD_MANAT_MULTIPLIER = 5;

const isInStock = (price: Prices): boolean => price.outOfStockAt == null;

/**
 * One banner-and-table block in the sheet. Both download modes produce these:
 * a category section carries its ancestor path, a brand section a single name.
 */
export interface PriceListSection {
  sectionId: string;
  sectionName: string;
  /** Ancestors first, the section itself last — `['Earphones', 'Apple']`. */
  sectionPath: string[];
  prices: Prices[];
}

// Depth-first walk of the tree, so sections come out in the order the
// categories appear in the app rather than the order they were clicked.
const orderedTreeIds = (categories: ExtendedCategory[]): string[] => {
  const ids: string[] = [];
  const walk = (nodes: ExtendedCategory[]) => {
    nodes.forEach((node) => {
      ids.push(node.id);
      if (node.successorCategories) walk(node.successorCategories);
    });
  };
  walk(categories);
  return ids;
};

/**
 * Turns the dropdown's raw next selection into a cascaded one: ticking a
 * category ticks its whole subtree, unticking one unticks its subtree.
 *
 * Only the categories the click actually changed are cascaded, so a child
 * unticked afterwards stays unticked — the parent and its other children keep
 * their own state instead of being re-selected on every render.
 */
export const cascadeCategorySelection = (
  categories: ExtendedCategory[],
  previous: string[],
  next: string[],
): string[] => {
  const before = new Set(previous);
  const after = new Set(next);
  const result = new Set(next);

  next
    .filter((id) => !before.has(id))
    .forEach((id) => {
      collectCategorySubtreeIds(categories, id).forEach((descendantId) =>
        result.add(descendantId),
      );
    });
  previous
    .filter((id) => !after.has(id))
    .forEach((id) => {
      collectCategorySubtreeIds(categories, id).forEach((descendantId) =>
        result.delete(descendantId),
      );
    });

  return orderedTreeIds(categories).filter((id) => result.has(id));
};

/** Sentinel value for the dropdown's select-all row — never a category id. */
export const ALL_CATEGORIES_OPTION = '__all__';

/**
 * Flips the select-all row: everything, unless everything is already picked,
 * in which case it clears — one row that both fills and empties the dropdown.
 */
export const toggleAllCategories = (
  categories: ExtendedCategory[],
  previous: string[],
): string[] => {
  const all = orderedTreeIds(categories);
  const selected = new Set(previous);
  return all.every((id) => selected.has(id)) ? [] : all;
};

/** A brand as the dropdown, the sheet banner and the file name show it. */
export interface BrandOption {
  id: string;
  name: string;
}

/** Sentinel value for the brand dropdown's select-all row — never a brand id. */
export const ALL_BRANDS_OPTION = '__all_brands__';

/** The brand dropdown's select-all row: fills, or clears once already full. */
export const toggleAllBrands = (
  brands: BrandOption[],
  previous: string[],
): string[] => {
  const all = brands.map((brand) => brand.id);
  const selected = new Set(previous);
  return all.every((id) => selected.has(id)) ? [] : all;
};

/**
 * Groups prices into one section per selected brand.
 *
 * Brands do not nest, so unlike categories there is no deepest owner to break a
 * tie: a price two selected brands both sell is listed under each of them.
 * Prices no branded product references are never exported, and a reference to a
 * price that has since been deleted is skipped.
 */
export const buildBrandPriceSections = (
  prices: Prices[],
  brands: BrandOption[],
  selectedIds: string[],
  brandPriceIds: Record<string, string[]>,
): PriceListSection[] => {
  const selected = new Set(selectedIds);
  const priceById = new Map(prices.map((price) => [price.id, price]));

  return brands
    .filter((brand) => selected.has(brand.id))
    .map((brand) => ({
      sectionId: brand.id,
      sectionName: brand.name,
      sectionPath: [brand.name],
      prices: (brandPriceIds[brand.id] ?? [])
        .map((id) => priceById.get(id))
        .filter((price): price is Prices => price != null && isInStock(price))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .filter((section) => section.prices.length > 0);
};

// The categories a person actually picked: a selected category whose ancestor
// is also selected only got there through the cascade above, so naming the
// file after it would repeat what the parent already says.
const selectionRootNames = (
  categories: ExtendedCategory[],
  selectedIds: string[],
  locale: string,
): string[] => {
  const selected = new Set(selectedIds);
  const names: string[] = [];
  const walk = (nodes: ExtendedCategory[], underSelected: boolean) => {
    nodes.forEach((node) => {
      const isSelected = selected.has(node.id);
      if (isSelected && !underSelected)
        names.push(parseName(node.name, locale));
      if (node.successorCategories) {
        walk(node.successorCategories, underSelected || isSelected);
      }
    });
  };
  walk(categories, false);
  return names;
};

const stampedFileName = (names: string[], date: Date): string => {
  const stamp = dayMonthYearFromDate(date);
  return names.length === 0
    ? `prices ${stamp}`
    : `${names.join(', ')} ${stamp}`;
};

/**
 * The name the download box starts with: the picked categories, then the date.
 * Editable on the page, so this is only a starting point.
 */
export const defaultPriceListFileName = (
  categories: ExtendedCategory[],
  selectedIds: string[],
  locale: string,
  date: Date,
): string =>
  stampedFileName(selectionRootNames(categories, selectedIds, locale), date);

/** The same starting point for brand mode: the picked brands, then the date. */
export const defaultBrandPriceListFileName = (
  brands: BrandOption[],
  selectedIds: string[],
  date: Date,
): string => {
  const selected = new Set(selectedIds);
  return stampedFileName(
    brands.filter((brand) => selected.has(brand.id)).map((brand) => brand.name),
    date,
  );
};

// Category names carry `/` and `:` (locale-tagged names, model numbers), which
// browsers either strip or read as a path when they hit the download attribute.
const ILLEGAL_FILE_NAME_CHARS = /[\\/:*?"<>|]/g;

/** Makes an edited name safe to hand to a download, extension included. */
export const priceListFileName = (name: string): string => {
  const base = name.replace(ILLEGAL_FILE_NAME_CHARS, '-').trim() || 'prices';
  return base.toLowerCase().endsWith('.xlsx') ? base : `${base}.xlsx`;
};

/**
 * Groups prices into one section per selected category.
 *
 * A price belongs to a selected category when its own `categoryId` is in that
 * category's subtree, so picking a parent also exports its subcategories'
 * prices. Selecting both a parent and its child lists each price once, under
 * the deepest selected category that claims it — otherwise the same row would
 * be printed twice in one sheet.
 *
 * Prices with no category of their own are never exported: the page offers no
 * way to select them.
 */
export const buildPriceSections = (
  prices: Prices[],
  categories: ExtendedCategory[],
  selectedIds: string[],
  locale: string,
): PriceListSection[] => {
  const selected = new Set(selectedIds);
  const ordered = orderedTreeIds(categories).filter((id) => selected.has(id));
  if (ordered.length === 0) return [];

  const subtrees = new Map<string, Set<string>>();
  ordered.forEach((id) => {
    subtrees.set(id, collectCategorySubtreeIds(categories, id));
  });

  // A deeper category's subtree is contained in its ancestor's, so the smallest
  // matching subtree is the deepest selected category claiming the price.
  const ownerOf = (categoryId: string): string | undefined => {
    let owner: string | undefined;
    let ownerSize = Infinity;
    ordered.forEach((id) => {
      const subtree = subtrees.get(id)!;
      if (subtree.has(categoryId) && subtree.size < ownerSize) {
        owner = id;
        ownerSize = subtree.size;
      }
    });
    return owner;
  };

  const grouped = new Map<string, Prices[]>();
  prices.forEach((price) => {
    if (price.categoryId == null) return;
    if (!isInStock(price)) return;
    const owner = ownerOf(price.categoryId);
    if (owner == null) return;
    if (!grouped.has(owner)) grouped.set(owner, []);
    grouped.get(owner)!.push(price);
  });

  // Names are only unique among siblings — several parents own an "Apple" — so
  // each section keeps the path that leads to it, not just its own name.
  const pathById = new Map<string, string[]>();
  const collectPaths = (nodes: ExtendedCategory[], ancestors: string[]) => {
    nodes.forEach((node) => {
      const path = [...ancestors, parseName(node.name, locale)];
      pathById.set(node.id, path);
      if (node.successorCategories)
        collectPaths(node.successorCategories, path);
    });
  };
  collectPaths(categories, []);

  return ordered
    .filter((id) => (grouped.get(id) ?? []).length > 0)
    .map((id) => {
      const path = pathById.get(id) ?? [];
      return {
        sectionId: id,
        sectionName: path[path.length - 1] ?? '',
        sectionPath: path,
        prices: [...grouped.get(id)!].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      };
    });
};

// The look of the admins' hand-made price list (pricelist_template.xlsx):
// light-blue title bar, yellow-and-red brand rows, thin grid, Calibri.
const TITLE_FILL = 'FFB4C6E7';
const HEADER_FILL = 'FF8EA9DB';
const BRAND_FILL = 'FFFFFF00';
const BRAND_FONT_COLOR = 'FFFF0000';
const BLACK = 'FF000000';
const MONEY_FORMAT = '#,##0';

const thin: Partial<ExcelJS.Border> = { style: 'thin' };
const medium: Partial<ExcelJS.Border> = { style: 'medium' };
const THIN_BOX: Partial<ExcelJS.Borders> = {
  left: thin,
  right: thin,
  top: thin,
  bottom: thin,
};
const MEDIUM_BOX: Partial<ExcelJS.Borders> = {
  left: medium,
  right: medium,
  top: medium,
  bottom: medium,
};

const solid = (argb: string): ExcelJS.Fill => ({
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb },
});

const CENTER: Partial<ExcelJS.Alignment> = {
  horizontal: 'center',
  vertical: 'middle',
};

function styleCell(
  cell: ExcelJS.Cell,
  style: {
    font: Partial<ExcelJS.Font>;
    alignment: Partial<ExcelJS.Alignment>;
    border: Partial<ExcelJS.Borders>;
    fill?: ExcelJS.Fill;
    numFmt?: string;
  },
) {
  cell.font = { name: 'Calibri', ...style.font };
  cell.alignment = style.alignment;
  cell.border = style.border;
  if (style.fill) cell.fill = style.fill;
  if (style.numFmt) cell.numFmt = style.numFmt;
}

// The stored manat figure, written as a plain number. It used to be a live
// formula against one rate cell, which only held while every price converted at
// the same rate; each price now carries its own, so a single anchor would
// misstate most of the sheet.
function tmtCell(storedTmt: string): ExcelJS.CellValue {
  const stored = Number(storedTmt);
  return Number.isNaN(stored) ? storedTmt : stored;
}

/** A dollar rate as the sheet needs it: the table row and the price lookup. */
export interface PriceListRate {
  id: number;
  name: string;
  rate: number;
  isDefault: boolean;
}

// The stored dollar figure, as a plain number when it is one.
function usdCell(storedUsd: string): ExcelJS.CellValue {
  const stored = Number(storedUsd);
  return Number.isNaN(stored) ? storedUsd : stored;
}

// The stored manat figure in old manat. Left blank when the stored figure is
// not a number, since there is nothing to multiply.
function oldManatCell(storedTmt: string): ExcelJS.CellValue {
  const stored = Number(storedTmt);
  return Number.isNaN(stored) ? null : stored * OLD_MANAT_MULTIPLIER;
}

/**
 * One sheet laid out like the admins' template: a title bar with the money
 * column headers, then per section a yellow brand row followed by its numbered
 * Name / manat / old-manat rows, with no gaps between sections.
 */
export async function buildPriceListBlob(
  sections: PriceListSection[],
  rates: PriceListRate[] = [],
): Promise<Blob> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'WebClient';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(PRICE_LIST_SHEET_NAME, {
    views: [{ zoomScale: 120, zoomScaleNormal: 120 }],
  });
  sheet.columns = [
    { width: 5 },
    { width: 41.43 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
    { width: 10 },
    { width: 3 },
    { width: 18 },
    { width: 10 },
  ];

  // Title bar
  sheet.getRow(1).height = 21.75;
  sheet.mergeCells('A1:B1');
  sheet.getCell('A1').value = SHEET_TITLE;
  const titleStyle = {
    font: { size: 16, bold: true, color: { argb: BLACK } },
    alignment: CENTER,
  };
  [1, 2].forEach((column) =>
    styleCell(sheet.getCell(1, column), {
      ...titleStyle,
      border: { bottom: thin },
      fill: solid(TITLE_FILL),
    }),
  );
  [TMT_HEADER, USD_HEADER, OLD_MANAT_HEADER, RATE_HEADER].forEach(
    (header, index) => {
      const cell = sheet.getCell(1, index + 3);
      cell.value = header;
      styleCell(cell, {
        ...titleStyle,
        border: MEDIUM_BOX,
        fill: solid(HEADER_FILL),
      });
    },
  );

  // Every dollar rate once, to the right of the list. Each price points at its
  // own rate's cell, so editing a rate here reprices every row that uses it.
  const rateCellById = new Map<number, string>();
  [RATE_NAME_HEADER, 'Rate'].forEach((header, index) => {
    const cell = sheet.getCell(1, 8 + index);
    cell.value = header;
    styleCell(cell, {
      ...titleStyle,
      font: { size: 14, bold: true, color: { argb: BLACK } },
      border: MEDIUM_BOX,
      fill: solid(HEADER_FILL),
    });
  });
  rates.forEach((rate, index) => {
    const rateRow = index + 2;
    sheet.getCell(rateRow, 8).value = rate.isDefault
      ? `${rate.name} (default)`
      : rate.name;
    styleCell(sheet.getCell(rateRow, 8), {
      font: { size: 12, bold: true, color: { argb: BLACK } },
      alignment: { vertical: 'middle' },
      border: THIN_BOX,
    });
    sheet.getCell(rateRow, 9).value = rate.rate;
    styleCell(sheet.getCell(rateRow, 9), {
      font: { size: 12, bold: true, color: { argb: BLACK } },
      alignment: CENTER,
      border: THIN_BOX,
      fill: solid(BRAND_FILL),
    });
    rateCellById.set(rate.id, `$I$${rateRow}`);
  });

  let row = 2;
  sections.forEach((section) => {
    // Brand / category row
    sheet.getRow(row).height = 18.75;
    styleCell(sheet.getCell(row, 1), {
      font: { size: 12, bold: true, color: { argb: BLACK } },
      alignment: CENTER,
      border: THIN_BOX,
    });
    sheet.getCell(row, 2).value = section.sectionPath.join(PATH_SEPARATOR);
    styleCell(sheet.getCell(row, 2), {
      font: { size: 14, bold: true, color: { argb: BRAND_FONT_COLOR } },
      alignment: { ...CENTER, wrapText: true },
      border: THIN_BOX,
      fill: solid(BRAND_FILL),
    });
    [3, 4, 5, 6].forEach((column) =>
      styleCell(sheet.getCell(row, column), {
        font: { size: 12, color: { argb: BLACK } },
        alignment: { vertical: 'middle' },
        border: THIN_BOX,
      }),
    );
    row += 1;

    section.prices.forEach((price, index) => {
      sheet.getRow(row).height = 15.75;
      sheet.getCell(row, 1).value = index + 1;
      styleCell(sheet.getCell(row, 1), {
        font: { size: 12, bold: true, color: { argb: BLACK } },
        alignment: { ...CENTER, wrapText: true },
        border: THIN_BOX,
      });
      sheet.getCell(row, 2).value = price.name;
      styleCell(sheet.getCell(row, 2), {
        font: { size: 12, bold: true, color: { argb: BLACK } },
        alignment: { vertical: 'middle', wrapText: true },
        border: THIN_BOX,
      });
      const rate = rateForPrice(price, rates);
      const rateCell = rate == null ? undefined : rateCellById.get(rate.id);
      const usd = Number(price.price);

      if (rate != null && rateCell != null && Number.isFinite(usd)) {
        // The cached results keep the figures visible in viewers that never
        // recalculate; they follow the same round-up the storefront applies.
        const tmt = tmtFromUsd(usd, rate.rate);
        sheet.getCell(row, 3).value = {
          formula: `ROUNDUP(D${row}*F${row},0)`,
          result: tmt,
        };
        sheet.getCell(row, 5).value = {
          formula: `C${row}*${OLD_MANAT_MULTIPLIER}`,
          result: tmt * OLD_MANAT_MULTIPLIER,
        };
        sheet.getCell(row, 6).value = { formula: rateCell, result: rate.rate };
      } else {
        // No rate on file, or a USD figure that is not a number: keep the
        // stored manat figure rather than a formula that cannot compute.
        sheet.getCell(row, 3).value = tmtCell(price.priceInTmt);
        sheet.getCell(row, 5).value = oldManatCell(price.priceInTmt);
      }
      styleCell(sheet.getCell(row, 3), {
        font: { size: 12, bold: true, color: { argb: BLACK } },
        alignment: CENTER,
        border: THIN_BOX,
        numFmt: MONEY_FORMAT,
      });
      sheet.getCell(row, 4).value = usdCell(price.price);
      styleCell(sheet.getCell(row, 4), {
        font: { size: 12, color: { argb: BLACK } },
        alignment: { vertical: 'middle' },
        border: THIN_BOX,
      });
      styleCell(sheet.getCell(row, 5), {
        font: { size: 12, color: { argb: BLACK } },
        alignment: CENTER,
        border: THIN_BOX,
        numFmt: MONEY_FORMAT,
      });
      styleCell(sheet.getCell(row, 6), {
        font: { size: 12, color: { argb: BLACK } },
        alignment: CENTER,
        border: THIN_BOX,
      });
      row += 1;
    });
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
