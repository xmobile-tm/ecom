import type { PriceSheetRow } from '@/lib/priceSheetPlan';
import { cellText, isFormulaCell } from '@/pages/admin/bulkEdit/lib';
import {
  decodePriceSaleMarker,
  PRICE_ID_COLUMN,
  PRICE_ID_HEADER,
  PRICE_LIST_SHEET_NAME,
  PRICE_SALE_COLUMN,
} from '@/pages/admin/prices/priceList/lib';
import * as ExcelJS from 'exceljs';

/** Thrown for any file that is not the Prices tab's own download. */
export const NOT_A_PRICE_SHEET = 'NOT_A_PRICE_SHEET';

// Positions in the sheet buildPriceListBlob writes.
const NAME_COLUMN = 2;
const TMT_COLUMN = 3;
const USD_COLUMN = 4;

export interface ParsedPriceRow extends PriceSheetRow {
  /** The banner text the row sits under, for grouping the review. */
  section: string;
}

export interface ParsedPriceSheet {
  rows: ParsedPriceRow[];
}

function matchesPrintedSale(tmtText: string, printedSale: string): boolean {
  if (tmtText === '' || printedSale === '') return false;
  const cellNum = Number(tmtText);
  const saleNum = Number(printedSale);
  if (Number.isFinite(cellNum) && Number.isFinite(saleNum)) {
    return cellNum === saleNum;
  }
  return tmtText === printedSale;
}

function readTmt(
  tmtValue: ExcelJS.CellValue,
  saleMarkerValue: ExcelJS.CellValue,
): string {
  if (isFormulaCell(tmtValue)) return '';
  const tmtText = cellText(tmtValue);
  const marker = decodePriceSaleMarker(cellText(saleMarkerValue));
  if (marker != null && matchesPrintedSale(tmtText, marker.sale)) {
    return marker.regular;
  }
  return tmtText;
}

/**
 * Reads the price rows back out of an editable price sheet.
 *
 * A row with an id is a price; a row without one is a banner, whose text
 * becomes the section for the rows below it. Only the id, USD and manat cells
 * are read: everything else on the sheet is there for a person. An untouched
 * manat formula reads as '' so the server works it out from USD at the price's
 * rate, rather than trusting a cached result Excel may never have refreshed.
 */
export async function parsePriceSheet(
  buffer: ArrayBuffer,
): Promise<ParsedPriceSheet> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new Error(NOT_A_PRICE_SHEET);
  }

  const sheet = workbook.getWorksheet(PRICE_LIST_SHEET_NAME);
  if (
    sheet == null ||
    cellText(sheet.getCell(1, PRICE_ID_COLUMN).value) !== PRICE_ID_HEADER
  ) {
    throw new Error(NOT_A_PRICE_SHEET);
  }

  const rows: ParsedPriceRow[] = [];
  let section = '';
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return; // title bar
    const id = cellText(row.getCell(PRICE_ID_COLUMN).value);
    if (id === '') {
      const banner = cellText(row.getCell(NAME_COLUMN).value);
      if (banner !== '') section = banner;
      return;
    }
    rows.push({
      row: rowNumber,
      id,
      usd: cellText(row.getCell(USD_COLUMN).value),
      tmt: readTmt(
        row.getCell(TMT_COLUMN).value,
        row.getCell(PRICE_SALE_COLUMN).value,
      ),
      section,
    });
  });

  return { rows };
}
