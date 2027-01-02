import type { Prices } from '@prisma/client';

import { regularPriceOf } from '@/pages/lib/priceDisplay';

export const SHEET_SAVE_CHUNK = 25;

// The save route's message for a failure that says nothing about the rows.
export const SHEET_SERVER_ERROR = 'serverError';

export interface PriceBase {
  name: string;
  price: string;
  priceInTmt: string;
  displayPriceTmt: string | null;
  salePriceTmt: string | null;
  categoryId: string | null;
  dollarRateId: number | null;
  isOutOfStock: boolean;
}

export type PriceSheetPatch = {
  name?: string;
  price?: string;
  priceInTmt?: string;
  displayPriceTmt?: string | null;
  salePriceTmt?: string | null;
  categoryId?: string | null;
  dollarRateId?: number | null;
  isOutOfStock?: boolean;
};

type PriceForBase = Pick<
  Prices,
  | 'name'
  | 'price'
  | 'priceInTmt'
  | 'displayPriceTmt'
  | 'salePriceTmt'
  | 'categoryId'
  | 'dollarRateId'
> & { outOfStockAt: Date | string | null };

export function baseOf(price: PriceForBase): PriceBase {
  return {
    name: price.name,
    price: price.price,
    priceInTmt: price.priceInTmt,
    displayPriceTmt: price.displayPriceTmt ?? null,
    salePriceTmt: price.salePriceTmt ?? null,
    categoryId: price.categoryId ?? null,
    dollarRateId: price.dollarRateId ?? null,
    isOutOfStock: price.outOfStockAt != null,
  };
}

function sameMoney(a: string, b: string): boolean {
  const ta = a.trim();
  const tb = b.trim();
  if (ta === tb) return true;
  if (ta === '' || tb === '') return false;
  const na = Number(ta);
  const nb = Number(tb);
  if (Number.isFinite(na) && Number.isFinite(nb)) {
    return na === nb;
  }
  return false;
}

function sameNullableMoney(a: string | null, b: string | null): boolean {
  const na = a == null || a.trim() === '' ? null : a;
  const nb = b == null || b.trim() === '' ? null : b;
  if (na == null && nb == null) return true;
  if (na == null || nb == null) return false;
  return sameMoney(na, nb);
}

/**
 * Only groups the patch touches can conflict. Money fields move together
 * (USD, TMT, shown regular price and rate) because an edit to one implies the
 * others were read from the same snapshot.
 */
export function hasConflict(
  base: PriceBase,
  current: PriceBase,
  patch: PriceSheetPatch,
  defaultRateId: number | null = null,
): boolean {
  const touchesMoney =
    patch.price !== undefined ||
    patch.priceInTmt !== undefined ||
    patch.displayPriceTmt !== undefined ||
    patch.dollarRateId !== undefined;

  if (touchesMoney) {
    if (!sameMoney(base.price, current.price)) return true;
    if (!sameMoney(base.priceInTmt, current.priceInTmt)) return true;
    if (!sameMoney(regularPriceOf(base), regularPriceOf(current))) return true;
    if (
      (base.dollarRateId ?? defaultRateId) !==
      (current.dollarRateId ?? defaultRateId)
    ) {
      return true;
    }
  }

  if (
    patch.salePriceTmt !== undefined &&
    !sameNullableMoney(base.salePriceTmt, current.salePriceTmt)
  ) {
    return true;
  }

  if (
    patch.categoryId !== undefined &&
    (base.categoryId ?? null) !== (current.categoryId ?? null)
  ) {
    return true;
  }

  if (
    patch.isOutOfStock !== undefined &&
    base.isOutOfStock !== current.isOutOfStock
  ) {
    return true;
  }

  if (patch.name !== undefined && base.name !== current.name) {
    return true;
  }

  return false;
}

/**
 * True when every field present in the patch already matches `current`, so a
 * retried save after a dropped response is a harmless no-op.
 */
export function isApplied(current: PriceBase, patch: PriceSheetPatch): boolean {
  if (patch.name !== undefined && current.name !== patch.name) {
    return false;
  }
  if (patch.price !== undefined && !sameMoney(current.price, patch.price)) {
    return false;
  }
  if (
    patch.priceInTmt !== undefined &&
    !sameMoney(current.priceInTmt, patch.priceInTmt)
  ) {
    return false;
  }
  if (patch.displayPriceTmt !== undefined) {
    const targetShown = regularPriceOf({
      priceInTmt: patch.priceInTmt ?? current.priceInTmt,
      displayPriceTmt: patch.displayPriceTmt,
    });
    if (!sameMoney(regularPriceOf(current), targetShown)) {
      return false;
    }
  }
  if (
    patch.salePriceTmt !== undefined &&
    !sameNullableMoney(current.salePriceTmt, patch.salePriceTmt)
  ) {
    return false;
  }
  if (
    patch.categoryId !== undefined &&
    (current.categoryId ?? null) !== (patch.categoryId ?? null)
  ) {
    return false;
  }
  if (
    patch.dollarRateId !== undefined &&
    (current.dollarRateId ?? null) !== (patch.dollarRateId ?? null)
  ) {
    return false;
  }
  if (
    patch.isOutOfStock !== undefined &&
    current.isOutOfStock !== patch.isOutOfStock
  ) {
    return false;
  }
  return true;
}
