/* eslint-disable no-continue */
import { salePriceOf } from '@/pages/lib/priceDisplay';
import type { ExtendedCategory } from '@/pages/lib/types';
import { parseName } from '@/pages/lib/utils';

import type { SheetEdits, SheetPrice } from './types';

// Matches PATH_SEPARATOR in src/pages/product/xlsxBanner.ts without pulling in exceljs.
const PATH_SEPARATOR = ' > ';
const UNCATEGORIZED_KEY = '__uncategorized__';

export type SheetRow =
  | { kind: 'section'; key: string; title: string }
  | { kind: 'price'; id: string; no: number };

export interface RowFilter {
  text: string;
  categoryId: string;
  only: '' | 'edited' | 'outOfStock' | 'onSale' | 'attention';
  rateId: number | null;
}

function matchesAllWords(haystack: string, words: string[]): boolean {
  const lower = haystack.toLowerCase();
  for (let i = 0; i < words.length; i += 1) {
    if (!lower.includes(words[i])) return false;
  }
  return true;
}

export function buildRows(
  prices: SheetPrice[],
  categories: ExtendedCategory[],
  locale: string,
  filter: RowFilter,
  edits: SheetEdits,
  noCategoryTitle: string,
): SheetRow[] {
  const orderedIds: string[] = [];
  const titleById = new Map<string, string>();
  const allowedCategories = filter.categoryId !== '' ? new Set<string>() : null;

  const walk = (
    nodes: ExtendedCategory[],
    prefix: string,
    inSelectedSubtree: boolean,
  ) => {
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      const name = parseName(node.name, locale);
      const title = prefix === '' ? name : `${prefix}${PATH_SEPARATOR}${name}`;
      orderedIds.push(node.id);
      titleById.set(node.id, title);

      const inSubtree = inSelectedSubtree || node.id === filter.categoryId;
      if (inSubtree && allowedCategories != null) {
        allowedCategories.add(node.id);
      }

      if (node.successorCategories && node.successorCategories.length > 0) {
        walk(node.successorCategories, title, inSubtree);
      }
    }
  };
  walk(categories, '', false);

  const trimmedText = filter.text.trim().toLowerCase();
  const words = trimmedText === '' ? [] : trimmedText.split(/\s+/);

  const grouped = new Map<string, SheetPrice[]>();
  const uncategorized: SheetPrice[] = [];

  for (let i = 0; i < prices.length; i += 1) {
    const price = prices[i];
    const edit = edits[price.id];
    const patch = edit?.patch;

    if (allowedCategories != null) {
      if (
        price.categoryId == null ||
        !allowedCategories.has(price.categoryId)
      ) {
        continue;
      }
    }

    if (filter.only === 'edited') {
      if (edit == null) continue;
    } else if (filter.only === 'attention') {
      if (edit?.notice == null) continue;
    } else if (filter.only === 'outOfStock') {
      const isOutOfStock =
        patch?.isOutOfStock !== undefined
          ? patch.isOutOfStock
          : price.outOfStockAt != null;
      if (!isOutOfStock) continue;
    } else if (filter.only === 'onSale') {
      const effectiveRow =
        patch == null
          ? price
          : {
              priceInTmt: patch.priceInTmt ?? price.priceInTmt,
              displayPriceTmt:
                patch.displayPriceTmt !== undefined
                  ? patch.displayPriceTmt
                  : price.displayPriceTmt,
              salePriceTmt:
                patch.salePriceTmt !== undefined
                  ? patch.salePriceTmt
                  : price.salePriceTmt,
            };
      if (salePriceOf(effectiveRow) == null) continue;
    }

    if (filter.rateId !== null) {
      const effectiveRateId =
        patch?.dollarRateId !== undefined
          ? patch.dollarRateId
          : price.dollarRateId;
      if (effectiveRateId !== filter.rateId) continue;
    }

    if (words.length > 0) {
      const matchesSaved = matchesAllWords(price.name, words);
      const matchesPending =
        !matchesSaved &&
        patch?.name !== undefined &&
        matchesAllWords(patch.name, words);
      if (!matchesSaved && !matchesPending) continue;
    }

    if (price.categoryId != null && titleById.has(price.categoryId)) {
      let bucket = grouped.get(price.categoryId);
      if (bucket == null) {
        bucket = [];
        grouped.set(price.categoryId, bucket);
      }
      bucket.push(price);
    } else {
      uncategorized.push(price);
    }
  }

  const collator = new Intl.Collator(locale || undefined);
  const comparePrices = (a: SheetPrice, b: SheetPrice): number => {
    const cmp = collator.compare(a.name, b.name);
    if (cmp !== 0) return cmp;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  };

  const rows: SheetRow[] = [];

  for (let i = 0; i < orderedIds.length; i += 1) {
    const catId = orderedIds[i];
    const bucket = grouped.get(catId);
    if (bucket == null || bucket.length === 0) continue;

    bucket.sort(comparePrices);
    rows.push({ kind: 'section', key: catId, title: titleById.get(catId)! });
    for (let j = 0; j < bucket.length; j += 1) {
      rows.push({ kind: 'price', id: bucket[j].id, no: j + 1 });
    }
  }

  if (uncategorized.length > 0) {
    uncategorized.sort(comparePrices);
    rows.push({
      kind: 'section',
      key: UNCATEGORIZED_KEY,
      title: noCategoryTitle,
    });
    for (let j = 0; j < uncategorized.length; j += 1) {
      rows.push({ kind: 'price', id: uncategorized[j].id, no: j + 1 });
    }
  }

  return rows;
}

export function findCells(
  rows: SheetRow[],
  getText: (row: SheetRow, col: number) => string,
  cols: number[],
  query: string,
): { row: number; col: number }[] {
  if (query === '') return [];
  const needle = query.toLowerCase();
  const matches: { row: number; col: number }[] = [];

  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r];
    if (row.kind !== 'price') continue;
    for (let c = 0; c < cols.length; c += 1) {
      const col = cols[c];
      if (getText(row, col).toLowerCase().includes(needle)) {
        matches.push({ row: r, col });
      }
    }
  }

  return matches;
}

export function replaceText(
  text: string,
  query: string,
  replacement: string,
): string {
  if (query === '') return text;
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const firstIdx = lowerText.indexOf(lowerQuery);
  if (firstIdx === -1) return text;

  const queryLen = lowerQuery.length;
  let result = text.slice(0, firstIdx) + replacement;
  let pos = firstIdx + queryLen;

  while (pos <= text.length) {
    const idx = lowerText.indexOf(lowerQuery, pos);
    if (idx === -1) {
      result += text.slice(pos);
      break;
    }
    result += text.slice(pos, idx) + replacement;
    pos = idx + queryLen;
  }

  return result;
}
