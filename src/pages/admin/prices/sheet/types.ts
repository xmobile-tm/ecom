import type { Prices } from '@prisma/client';

import type { PriceBase, PriceSheetPatch } from '@/lib/priceSheetSave';

export type SheetPrice = Prices & {
  product?: { id: string; name: string } | null;
};

export interface SheetRate {
  id: number;
  name: string;
  rate: number;
  isDefault: boolean;
}

export type SheetField =
  | 'name'
  | 'tmt'
  | 'usd'
  | 'display'
  | 'sale'
  | 'rate'
  | 'category'
  | 'outOfStock';

export type SheetNotice =
  | 'conflict'
  | 'repriced'
  | 'saleInvalid'
  | 'missing'
  | 'choiceGone';

export interface SheetEdit {
  id: string;
  base: PriceBase;
  patch: PriceSheetPatch;
  source?: 'usd' | 'tmt';
  rate?: number;
  queued?: boolean;
  notice?: SheetNotice;
  theirs?: PriceBase;
}

export type SheetEdits = Record<string, SheetEdit>;

export interface CellChange {
  id: string;
  field: SheetField;
  value: string | number | boolean | null;
}
