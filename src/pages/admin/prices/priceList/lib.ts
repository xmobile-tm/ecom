import type { ExtendedCategory } from '@/pages/lib/types';
import { rateForPrice } from '@/lib/dollarRates';
import { salePriceOf, tmtFromUsd } from '@/pages/lib/priceDisplay';
import { parseName } from '@/pages/lib/utils';
import { dayMonthYearFromDate } from '@/pages/admin/procurement/lib/utils';
import { collectCategorySubtreeIds } from '@/pages/product/utils';
import { PATH_SEPARATOR } from '@/pages/product/xlsxBanner';
import type { Prices } from '@prisma/client';
import * as ExcelJS from 'exceljs';

export const PRICE_LIST_SHEET_NAME = 'Prices';

// Each row carries the USD price, the manat price (a formula: USD x rate,
// rounded up like the storefront) and the rate it uses. "TKM" (old price) is
// the manat figure times five. A rate table sits beside the prices. Rows with
// no rate on file fall back to the stored manat figure.
const TMT_HEADER = 'MANAT';
const USD_HEADER = 'USD';
const RATE_HEADER = 'Kurs';
const RATE_NAME_HEADER = 'Kurs ady';
const OLD_MANAT_HEADER = 'TKM';

const OLD_MANAT_MULTIPLIER = 5;

const isInStock = (price: Prices): boolean => price.outOfStockAt == null;

/**
 * The price list is what customers can buy, so sold-out rows are left out. The
 * bulk upload sheet is for correcting prices, sold-out ones included.
 */
export interface PriceSectionOptions {
  includeOutOfStock?: boolean;
  /**
   * List a price shared by several brands only under the first of them. The
   * upload sheet needs this: a price row is keyed by its id, so a second copy
   * would be read as a conflicting duplicate.
   */
  uniquePrices?: boolean;
}

const keepsPrice = (price: Prices, options: PriceSectionOptions): boolean =>
  options.includeOutOfStock === true || isInStock(price);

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
  options: PriceSectionOptions = {},
): PriceListSection[] => {
  const selected = new Set(selectedIds);
  const priceById = new Map(prices.map((price) => [price.id, price]));
  const listed = new Set<string>();

  return brands
    .filter((brand) => selected.has(brand.id))
    .map((brand) => ({
      sectionId: brand.id,
      sectionName: brand.name,
      sectionPath: [brand.name],
      prices: (brandPriceIds[brand.id] ?? [])
        .filter((id) => {
          if (options.uniquePrices !== true) return true;
          if (listed.has(id)) return false;
          listed.add(id);
          return true;
        })
        .map((id) => priceById.get(id))
        .filter(
          (price): price is Prices =>
            price != null && keepsPrice(price, options),
        )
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
  options: PriceSectionOptions = {},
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
    if (!keepsPrice(price, options)) return;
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
const TITLE_FILL = 'FFB9CDE5';
const HEADER_FILL = 'FF95B3D7';
const BRAND_FILL = 'FFFFFF00';
const BRAND_FONT_COLOR = 'FFFF0000';
const BLACK = 'FF000000';
const MONEY_FORMAT = '#,##0;-#,##0;"-"';
const DARK_HEADER_FILL = 'FF4F81BD';

const NAME_COLUMN_WIDTH = 41.43;
const BANNER_ROW_HEIGHT = 18.75;
const PRICE_ROW_HEIGHT = 15.75;
// Rough characters that fit per unit of column width at each font: the banner
// is 14pt bold, the product names 12pt bold. Slightly pessimistic on purpose,
// since a row that is a touch too tall beats a word cut off.
const BANNER_CHARS_PER_WIDTH = 0.82;
const NAME_CHARS_PER_WIDTH = 1;

// Excel never grows a row for wrapped text it did not lay out itself, so the
// height is set here: one base height per line the text needs, which is double
// for two lines, triple for three, and the overflow drops to the next line.
function rowHeight(
  base: number,
  text: string,
  columnWidth: number,
  charsPerWidth: number,
): number {
  const perLine = Math.max(1, Math.floor(columnWidth * charsPerWidth));
  return base * Math.max(1, Math.ceil(text.trim().length / perLine));
}

// Column positions: No, Name, then the template's money strip.
const COL_TMT = 3;
const COL_USD = 4;
const COL_SPACER = 5;
const COL_OLD = 6;
const COL_RATE = 8;
const COL_RATE_TABLE = 10;

/**
 * The bulk upload sheet's extra column: each price row's id, hidden and locked,
 * well clear of the rate table. It is how an uploaded row finds its price, and
 * its header is how the upload tells this sheet from the plain price list.
 */
export const PRICE_ID_COLUMN = 13;
export const PRICE_ID_HEADER = 'ID';

/**
 * Hidden column beside the id column for rows where an active sale price was
 * printed into column C on a sheet with ids. Stores the printed sale value and
 * what a regular-price sheet would have held in column C, so uploading the
 * sheet back does not save the sale price as the regular price.
 */
export const PRICE_SALE_COLUMN = 14;
export const PRICE_SALE_HEADER = 'SALE';

export interface PriceSaleMarker {
  /** The sale figure printed into column C. */
  sale: string;
  /**
   * What a regular-price sheet would have parsed from column C: '' for a
   * formula, the pinned literal when pinned, or the stored manat figure in the
   * no-rate / non-numeric USD branch.
   */
  regular: string;
}

export function encodePriceSaleMarker(marker: PriceSaleMarker): string {
  return JSON.stringify(marker);
}

export function decodePriceSaleMarker(raw: string): PriceSaleMarker | null {
  if (!raw.startsWith('{')) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as { sale?: unknown }).sale === 'string' &&
      typeof (parsed as { regular?: unknown }).regular === 'string'
    ) {
      const { sale, regular } = parsed as { sale: string; regular: string };
      return sale === '' ? null : { sale, regular };
    }
  } catch {
    // Not a sale marker; fall back to reading column C directly.
  }
  return null;
}

const SOLD_OUT_FONT_COLOR = 'FF808080';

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

// The stored manat figure, written as a plain number. Used only when a row has
// no usable rate or USD figure to build the formula from.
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

export interface PriceListColumns {
  manat: boolean;
  usd: boolean;
  oldManat: boolean;
  rate: boolean;
  rateTable: boolean;
}

const ALL_COLUMNS: PriceListColumns = {
  manat: true,
  usd: true,
  oldManat: true,
  rate: true,
  rateTable: true,
};

export interface PriceListBlobOptions {
  /**
   * The bulk upload variant: a hidden price-id column, sold-out rows marked,
   * hand-pinned manat figures kept as literals, and only the manat and USD
   * cells of price rows open to typing.
   */
  editable?: boolean;
  /** Appended to a sold-out row's name whenever provided. */
  soldOutLabel?: string;
  /** Which optional money/rate columns to include (defaults to all true). */
  columns?: PriceListColumns;
  /**
   * Write the hidden price-id column and keep pinned manat figures as literals,
   * without sheet protection or cell unlocking. Ignored unless manat, usd, and
   * at least one of rate or rateTable are included.
   */
  withIds?: boolean;
}

// A stored manat figure that the formula would not reproduce was typed by
// hand. The uploadable sheet writes it as a literal, since an untouched formula
// means "work it out from USD" on upload, and that would quietly undo the pin
// every time the sheet went round. A zero or non-number is not a pin, just a
// figure never filled in.
const isPinnedTmt = (storedTmt: string, computed: number): boolean => {
  const stored = Number(storedTmt);
  return Number.isFinite(stored) && stored > 0 && stored !== computed;
};

/**
 * One sheet laid out like the admins' template: a title bar with the money
 * column headers, then per section a yellow brand row followed by its numbered
 * Name / manat / old-manat rows, with no gaps between sections.
 */
export async function buildPriceListBlob(
  sections: PriceListSection[],
  rates: PriceListRate[] = [],
  title = 'PRICES',
  options: PriceListBlobOptions = {},
): Promise<Blob> {
  const editable = options.editable === true;
  const columns: PriceListColumns = options.columns ?? ALL_COLUMNS;
  const hasRateSource = columns.rate || columns.rateTable;
  const includeIds =
    editable ||
    (options.withIds === true && columns.manat && columns.usd && hasRateSource);
  const markSoldOut = editable || Boolean(options.soldOutLabel);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'WebClient';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(PRICE_LIST_SHEET_NAME, {
    views: [
      { state: 'frozen', ySplit: 1, zoomScale: 120, zoomScaleNormal: 120 },
    ],
  });
  sheet.columns = [
    { width: 5 },
    { width: NAME_COLUMN_WIDTH },
    { width: 12 }, // C: manat
    { width: 11.57 }, // D: USD
    { width: 11.43 }, // E: dark blue spacer
    { width: 17.14 }, // F: old manat
    { width: 11.57 }, // G: spacer
    { width: 11 }, // H: rate
    { width: 3 }, // I: gap
    { width: 18 }, // J: rate table, name
    { width: 10 }, // K: rate table, value
  ];

  if (!columns.manat) sheet.getColumn(COL_TMT).hidden = true;
  if (!columns.usd) sheet.getColumn(COL_USD).hidden = true;
  if (!columns.oldManat) sheet.getColumn(COL_OLD).hidden = true;
  if (!columns.rate) sheet.getColumn(COL_RATE).hidden = true;
  if (!columns.rateTable) {
    sheet.getColumn(COL_RATE_TABLE).hidden = true;
    sheet.getColumn(COL_RATE_TABLE + 1).hidden = true;
  }

  // Title bar
  sheet.getRow(1).height = 21.75;
  sheet.mergeCells('A1:B1');
  sheet.getCell('A1').value = title;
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
  const headerStyle = {
    ...titleStyle,
    border: MEDIUM_BOX,
    fill: solid(HEADER_FILL),
  };
  const darkHeaderStyle = {
    font: { size: 14, bold: true, color: { argb: BLACK } },
    alignment: CENTER,
    border: MEDIUM_BOX,
    fill: solid(DARK_HEADER_FILL),
  };
  // Same strip as the template: manat and USD headers in light blue, then a
  // dark blue spacer, the old-manat header, and the yellow rate header.
  if (columns.manat) {
    sheet.getCell(1, COL_TMT).value = TMT_HEADER;
    styleCell(sheet.getCell(1, COL_TMT), headerStyle);
  }
  if (columns.usd) {
    sheet.getCell(1, COL_USD).value = USD_HEADER;
    styleCell(sheet.getCell(1, COL_USD), headerStyle);
  }
  styleCell(sheet.getCell(1, COL_SPACER), darkHeaderStyle);
  if (columns.oldManat) {
    sheet.getCell(1, COL_OLD).value = OLD_MANAT_HEADER;
    styleCell(sheet.getCell(1, COL_OLD), darkHeaderStyle);
  }
  if (columns.rate) {
    sheet.getCell(1, COL_RATE).value = RATE_HEADER;
    styleCell(sheet.getCell(1, COL_RATE), {
      ...darkHeaderStyle,
      fill: solid(BRAND_FILL),
    });
  }

  // Every dollar rate once, to the right of the list. Each price points at its
  // own rate's cell, so editing a rate here reprices every row that uses it.
  const rateCellById = new Map<number, string>();
  if (columns.rateTable) {
    [RATE_NAME_HEADER, 'Rate'].forEach((header, index) => {
      const cell = sheet.getCell(1, COL_RATE_TABLE + index);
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
      sheet.getCell(rateRow, COL_RATE_TABLE).value = rate.isDefault
        ? `${rate.name} (default)`
        : rate.name;
      styleCell(sheet.getCell(rateRow, COL_RATE_TABLE), {
        font: { size: 12, bold: true, color: { argb: BLACK } },
        alignment: { vertical: 'middle' },
        border: THIN_BOX,
      });
      sheet.getCell(rateRow, COL_RATE_TABLE + 1).value = rate.rate;
      styleCell(sheet.getCell(rateRow, COL_RATE_TABLE + 1), {
        font: { size: 12, bold: true, color: { argb: BLACK } },
        alignment: CENTER,
        border: THIN_BOX,
        fill: solid(BRAND_FILL),
      });
      rateCellById.set(rate.id, `$K$${rateRow}`);
    });
  }

  if (includeIds) {
    const idColumn = sheet.getColumn(PRICE_ID_COLUMN);
    idColumn.hidden = true;
    idColumn.width = 38;
    sheet.getCell(1, PRICE_ID_COLUMN).value = PRICE_ID_HEADER;
  }

  const bannerColumns = [
    columns.manat ? COL_TMT : null,
    columns.usd ? COL_USD : null,
    columns.oldManat ? COL_OLD : null,
    columns.rate ? COL_RATE : null,
  ].filter((column): column is number => column != null);

  let hasSaleMarker = false;
  let row = 2;
  sections.forEach((section) => {
    // Brand / category row
    const bannerText = section.sectionPath.join(PATH_SEPARATOR);
    sheet.getRow(row).height = rowHeight(
      BANNER_ROW_HEIGHT,
      bannerText,
      NAME_COLUMN_WIDTH,
      BANNER_CHARS_PER_WIDTH,
    );
    styleCell(sheet.getCell(row, 1), {
      font: { size: 12, bold: true, color: { argb: BLACK } },
      alignment: CENTER,
      border: THIN_BOX,
    });
    sheet.getCell(row, 2).value = bannerText;
    styleCell(sheet.getCell(row, 2), {
      font: { size: 14, bold: true, color: { argb: BRAND_FONT_COLOR } },
      alignment: { ...CENTER, wrapText: true },
      border: THIN_BOX,
      fill: solid(BRAND_FILL),
    });
    bannerColumns.forEach((column) =>
      styleCell(sheet.getCell(row, column), {
        font: { size: 12, color: { argb: BLACK } },
        alignment: { vertical: 'middle' },
        border: THIN_BOX,
      }),
    );
    row += 1;

    section.prices.forEach((price, index) => {
      const soldOut = markSoldOut && !isInStock(price);
      const name =
        soldOut && options.soldOutLabel
          ? `${price.name} (${options.soldOutLabel})`
          : price.name;
      const nameColor = soldOut ? SOLD_OUT_FONT_COLOR : BLACK;
      sheet.getRow(row).height = rowHeight(
        PRICE_ROW_HEIGHT,
        name,
        NAME_COLUMN_WIDTH,
        NAME_CHARS_PER_WIDTH,
      );
      sheet.getCell(row, 1).value = index + 1;
      styleCell(sheet.getCell(row, 1), {
        font: { size: 12, bold: true, color: { argb: BLACK } },
        alignment: { ...CENTER, wrapText: true },
        border: THIN_BOX,
      });
      sheet.getCell(row, 2).value = name;
      styleCell(sheet.getCell(row, 2), {
        font: { size: 12, bold: true, color: { argb: nameColor } },
        alignment: { vertical: 'middle', wrapText: true },
        border: THIN_BOX,
      });
      const rate = rateForPrice(price, rates);
      const rateCell =
        columns.rateTable && rate != null
          ? rateCellById.get(rate.id)
          : undefined;
      const usd = Number(price.price);
      // The price list quotes what the shop charges, so a running sale replaces
      // the manat figure. The upload sheet edits the regular price and ignores it.
      const sale = editable ? null : salePriceOf(price);
      let saleMarker: PriceSaleMarker | null = null;

      if (rate != null && Number.isFinite(usd)) {
        // The cached results keep the figures visible in viewers that never
        // recalculate; they follow the same round-up the storefront applies.
        const computed = tmtFromUsd(usd, rate.rate);
        const pinned = includeIds && isPinnedTmt(price.priceInTmt, computed);
        const literal = sale ?? (pinned ? price.priceInTmt : null);
        const tmt = literal == null ? computed : Number(literal);
        if (columns.manat) {
          const rateRef = columns.rate ? `H${row}` : rateCell;
          if (literal != null || !columns.usd || rateRef == null) {
            sheet.getCell(row, COL_TMT).value = tmt;
          } else {
            sheet.getCell(row, COL_TMT).value = {
              formula: `ROUNDUP(D${row}*${rateRef},0)`,
              result: tmt,
            };
          }
          if (includeIds && sale != null) {
            // What column C would read back as without the sale: '' for a formula.
            let regular = '';
            if (pinned) regular = String(Number(price.priceInTmt));
            else if (!columns.usd || rateRef == null)
              regular = String(computed);
            saleMarker = { sale: String(tmt), regular };
          }
        }
        if (columns.oldManat) {
          sheet.getCell(row, COL_OLD).value = columns.manat
            ? {
                formula: `C${row}*${OLD_MANAT_MULTIPLIER}`,
                result: tmt * OLD_MANAT_MULTIPLIER,
              }
            : tmt * OLD_MANAT_MULTIPLIER;
        }
        if (columns.rate) {
          sheet.getCell(row, COL_RATE).value =
            rateCell != null
              ? { formula: rateCell, result: rate.rate }
              : rate.rate;
        }
      } else {
        // No rate on file, or a USD figure that is not a number: keep the
        // stored manat figure rather than a formula that cannot compute.
        if (columns.manat) {
          const written = tmtCell(sale ?? price.priceInTmt);
          sheet.getCell(row, COL_TMT).value = written;
          if (includeIds && sale != null) {
            const regularCell = tmtCell(price.priceInTmt);
            const regular =
              typeof regularCell === 'string'
                ? regularCell.trim()
                : String(regularCell);
            saleMarker = {
              sale:
                typeof written === 'string' ? written.trim() : String(written),
              regular,
            };
          }
        }
        if (columns.oldManat) {
          sheet.getCell(row, COL_OLD).value = oldManatCell(
            sale ?? price.priceInTmt,
          );
        }
      }
      if (columns.manat) {
        styleCell(sheet.getCell(row, COL_TMT), {
          font: { size: 12, bold: true, color: { argb: BLACK } },
          alignment: CENTER,
          border: THIN_BOX,
          numFmt: MONEY_FORMAT,
        });
      }
      if (columns.usd) {
        sheet.getCell(row, COL_USD).value = usdCell(price.price);
        styleCell(sheet.getCell(row, COL_USD), {
          font: { size: 12, color: { argb: BLACK } },
          alignment: { vertical: 'middle' },
          border: THIN_BOX,
        });
      }
      if (columns.oldManat) {
        styleCell(sheet.getCell(row, COL_OLD), {
          font: { size: 12, color: { argb: BLACK } },
          alignment: CENTER,
          border: THIN_BOX,
          numFmt: MONEY_FORMAT,
        });
      }
      if (columns.rate) {
        styleCell(sheet.getCell(row, COL_RATE), {
          font: { size: 12, color: { argb: BLACK } },
          alignment: CENTER,
          border: THIN_BOX,
        });
      }
      if (includeIds) {
        sheet.getCell(row, PRICE_ID_COLUMN).value = price.id;
      }
      if (saleMarker != null) {
        sheet.getCell(row, PRICE_SALE_COLUMN).value =
          encodePriceSaleMarker(saleMarker);
        hasSaleMarker = true;
      }
      if (editable) {
        // After styleCell, which leaves protection alone: the cells start out
        // locked like every other, and these two are the only ones opened.
        if (columns.manat) {
          sheet.getCell(row, COL_TMT).protection = { locked: false };
        }
        if (columns.usd) {
          sheet.getCell(row, COL_USD).protection = { locked: false };
        }
      }
      row += 1;
    });
  });

  if (hasSaleMarker) {
    const saleColumn = sheet.getColumn(PRICE_SALE_COLUMN);
    saleColumn.hidden = true;
    sheet.getCell(1, PRICE_SALE_COLUMN).value = PRICE_SALE_HEADER;
  }

  // A guardrail against a stray drag over the names or the rate table, not a
  // security boundary: the upload reads only the id, USD and manat cells, and
  // the server refuses an id it does not know. Sorting stays off because a
  // row's position is what puts it under its banner, and inserting rows stays
  // off because this sheet cannot create prices.
  if (editable) {
    await sheet.protect('', {
      selectLockedCells: true,
      selectUnlockedCells: true,
      formatCells: true,
      formatColumns: true,
      formatRows: true,
      insertRows: false,
      deleteRows: false,
      sort: false,
      autoFilter: false,
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
