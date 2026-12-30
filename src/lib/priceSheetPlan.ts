import { rateForPrice, type RateLike } from '@/lib/dollarRates';
import {
  displayTmtFromUsd,
  parsePrice,
  salePriceOf,
  tmtFromUsd,
} from '@/pages/lib/priceDisplay';

/**
 * Works out what an uploaded price sheet (the Prices tab of the bulk upload
 * page) would change. Pure, so the endpoint's dry run and its apply plan the
 * same way, and the rules are unit-tested without a database.
 */

/** A manat move larger than this share of the old figure is flagged. */
export const BIG_CHANGE_RATIO = 0.3;
/** Same cap the Products tab uses: more than this is split into uploads. */
export const MAX_PRICE_SHEET_CHANGES = 1000;
export const MAX_PRICE_SHEET_ROWS = 5000;

/** Codes rather than sentences, so the page can show them in any locale. */
export type PriceSheetErrorCode =
  | 'unknownPrice'
  | 'duplicatePrice'
  | 'missingUsd'
  | 'invalidUsd'
  | 'invalidTmt'
  | 'noRate'
  | 'stale'
  | 'tooManyChanges'
  | 'tooManyRows';

/** One price row as read from the sheet. `tmt` is '' for an untouched formula. */
export interface PriceSheetRow {
  row: number;
  id: string;
  usd: string;
  tmt: string;
}

/** The stored price a row is compared with. */
export interface PriceSheetCurrent {
  id: string;
  name: string;
  price: string;
  priceInTmt: string;
  displayPriceTmt: string | null;
  salePriceTmt: string | null;
  outOfStockAt: Date | string | null;
  dollarRateId: number | null;
}

export interface PriceSheetAmounts {
  usd: string;
  tmt: string;
}

export interface PriceSheetChange {
  id: string;
  row: number;
  name: string;
  from: PriceSheetAmounts;
  to: PriceSheetAmounts;
  /** Only the columns that change, ready for `updatePrices`. */
  data: { price?: string; priceInTmt?: string; displayPriceTmt?: string };
  bigChange: boolean;
  /** The manat figure was typed, not left to the dollar formula. */
  pinned: boolean;
  /** The new regular price no longer sits above the active sale price. */
  saleEnds: boolean;
}

export interface PriceSheetError {
  /** The Excel row; 0 for a problem with the upload as a whole. */
  row: number;
  code: PriceSheetErrorCode;
  name?: string;
  value?: string;
}

export interface PriceSheetPlan {
  changes: PriceSheetChange[];
  unchangedCount: number;
  errors: PriceSheetError[];
}

// Same reading as the Products tab: thousands separators are tolerated, and a
// price is never negative.
function parseAmount(raw: string): number | undefined {
  const value = Number(raw.replace(/,/g, ''));
  if (raw.trim() === '' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return value;
}

// Stored figures are strings, and the sheet hands back numbers: "100" and
// 100.00 are the same price. A stored figure that is not a number at all
// (legacy 'NaN') never equals anything, so a real figure replaces it.
const sameAmount = (stored: string, next: string): boolean => {
  const a = Number(stored);
  const b = Number(next);
  return Number.isFinite(a) && Number.isFinite(b) && a === b;
};

const isBigChange = (from: string, to: string): boolean => {
  const before = Number(from);
  const after = Number(to);
  if (!Number.isFinite(before) || before <= 0 || !Number.isFinite(after)) {
    return false;
  }
  // toFixed absorbs float noise, so exactly 30% is not "above" 30%.
  return (
    parseFloat((Math.abs(after - before) / before).toFixed(6)) >
    BIG_CHANGE_RATIO
  );
};

const amountText = (value: number): string => String(parsePrice(String(value)));

/**
 * The endpoint refuses more rows than this in one request, so the page checks
 * first: before offering the download, and before posting an upload. Returns
 * the error to show, or undefined when the count fits.
 */
export function priceSheetRowLimitError(
  rowCount: number,
): PriceSheetError | undefined {
  return rowCount > MAX_PRICE_SHEET_ROWS
    ? { row: 0, code: 'tooManyRows', value: String(MAX_PRICE_SHEET_ROWS) }
    : undefined;
}

export function planPriceSheet(
  rows: PriceSheetRow[],
  currentById: Map<string, PriceSheetCurrent>,
  rates: RateLike[],
): PriceSheetPlan {
  const changes: PriceSheetChange[] = [];
  const errors: PriceSheetError[] = [];
  const seen = new Set<string>();
  let unchangedCount = 0;

  rows.forEach(({ row, id, usd: usdCell, tmt: tmtCell }) => {
    const current = currentById.get(id);
    if (current == null) {
      errors.push({ row, code: 'unknownPrice' });
      return;
    }
    const { name } = current;
    if (seen.has(id)) {
      errors.push({ row, code: 'duplicatePrice', name });
      return;
    }
    seen.add(id);

    if (usdCell.trim() === '') {
      errors.push({ row, code: 'missingUsd', name });
      return;
    }
    const usd = parseAmount(usdCell);
    // A legacy non-number (such as 'NaN') goes out in the sheet as text and
    // comes back the same. Left as it was, it is no edit, so it must not block
    // the upload; only the manat figure next to it can still change.
    const legacyUsd = usd == null && usdCell.trim() === current.price.trim();
    if (usd == null && !legacyUsd) {
      errors.push({ row, code: 'invalidUsd', name, value: usdCell });
      return;
    }
    const typedTmt = tmtCell.trim() === '' ? undefined : parseAmount(tmtCell);
    if (tmtCell.trim() !== '' && typedTmt == null) {
      errors.push({ row, code: 'invalidTmt', name, value: tmtCell });
      return;
    }

    const nextUsd = usd == null ? current.price : amountText(usd);
    let nextTmt: string;
    let nextDisplay: string;
    if (usd == null && typedTmt == null) {
      // Nothing to work the manat figure out from, and none typed.
      unchangedCount += 1;
      return;
    }
    const rate = rateForPrice(current, rates);
    const usableRate = rate != null && rate.rate > 0 ? rate.rate : undefined;
    // A figure equal to what the formula gives is the formula's own result,
    // left behind by pasting values over the column, not a price someone
    // chose: it is worked out from USD like an untouched formula, so the shown
    // price keeps its rounding.
    const pinned =
      typedTmt != null &&
      (usd == null ||
        usableRate == null ||
        typedTmt !== tmtFromUsd(usd, usableRate));
    if (pinned) {
      // A typed manat figure is a pin: it is what the customer sees.
      nextTmt = amountText(typedTmt!);
      nextDisplay = nextTmt;
    } else {
      if (usableRate == null) {
        errors.push({ row, code: 'noRate', name });
        return;
      }
      nextTmt = String(tmtFromUsd(usd!, usableRate));
      nextDisplay = String(displayTmtFromUsd(usd!, usableRate));
    }

    const data: PriceSheetChange['data'] = {};
    if (usd != null && !sameAmount(current.price, nextUsd)) {
      data.price = nextUsd;
    }
    if (!sameAmount(current.priceInTmt, nextTmt)) {
      data.priceInTmt = nextTmt;
      data.displayPriceTmt = nextDisplay;
    }
    if (Object.keys(data).length === 0) {
      unchangedCount += 1;
      return;
    }

    const before = {
      priceInTmt: current.priceInTmt,
      displayPriceTmt: current.displayPriceTmt,
      salePriceTmt: current.salePriceTmt,
    };
    const after = {
      ...before,
      ...(data.priceInTmt == null
        ? {}
        : {
            priceInTmt: data.priceInTmt,
            displayPriceTmt: data.displayPriceTmt ?? null,
          }),
    };
    changes.push({
      id,
      row,
      name,
      from: { usd: current.price, tmt: current.priceInTmt },
      to: { usd: data.price ?? current.price, tmt: after.priceInTmt },
      data,
      pinned,
      bigChange: isBigChange(current.priceInTmt, after.priceInTmt),
      saleEnds: salePriceOf(before) != null && salePriceOf(after) == null,
    });
  });

  if (changes.length > MAX_PRICE_SHEET_CHANGES) {
    errors.push({ row: 0, code: 'tooManyChanges' });
  }

  return { changes, unchangedCount, errors };
}
