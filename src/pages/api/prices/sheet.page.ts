import { NextApiRequest, NextApiResponse } from 'next';
import { z } from 'zod';

import dbClient from '@/lib/dbClient';
import {
  rateForPrice,
  recomputedPriceFields,
  type RateLike,
} from '@/lib/dollarRates';
import {
  SHEET_SERVER_ERROR,
  baseOf,
  hasConflict,
  isApplied,
  SHEET_SAVE_CHUNK,
  type PriceBase,
  type PriceSheetPatch,
} from '@/lib/priceSheetSave';
import { updatePrices, type PriceEdit } from '@/lib/priceWrites';
import addCors from '@/pages/api/utils/addCors';
import { requireStaffBearerAuth } from '@/pages/api/utils/staffAuth';
import { salePriceOf, type PriceRowLike } from '@/pages/lib/priceDisplay';
import { PriceWithOwner, ResponseApi } from '@/pages/lib/types';

const filepath = 'src/pages/api/prices/sheet.page.ts';

const PLAIN_DECIMAL = /^[0-9]+(\.[0-9]+)?$/;

const PRODUCT_INCLUDE = {
  product: { select: { id: true, name: true } },
} as const;

const moneyStringSchema = z
  .string()
  .regex(PLAIN_DECIMAL, 'Must be a plain non-negative decimal')
  .refine((value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0;
  }, 'Must be a finite non-negative number');

const positiveMoneyStringSchema = moneyStringSchema.refine(
  (value) => Number(value) > 0,
  'Price must be greater than zero',
);

// Base strings accept any string because legacy rows can store 'NaN'.
const baseSchema = z.object({
  name: z.string(),
  price: z.string(),
  priceInTmt: z.string(),
  displayPriceTmt: z.string().nullable(),
  salePriceTmt: z.string().nullable(),
  categoryId: z.string().nullable(),
  dollarRateId: z.number().int().nullable(),
  isOutOfStock: z.boolean(),
});

const patchSchema = z
  .object({
    name: z
      .string()
      .refine((value) => value.trim().length > 0, 'Name cannot be empty')
      .optional(),
    price: positiveMoneyStringSchema.optional(),
    priceInTmt: moneyStringSchema.optional(),
    displayPriceTmt: moneyStringSchema.nullable().optional(),
    salePriceTmt: moneyStringSchema.nullable().optional(),
    categoryId: z.string().min(1).nullable().optional(),
    dollarRateId: z.number().int().nullable().optional(),
    isOutOfStock: z.boolean().optional(),
  })
  .strict()
  .refine(
    (patch) => Object.values(patch).some((value) => value !== undefined),
    { message: 'Patch cannot be empty' },
  );

const editSchema = z.object({
  id: z.string().min(1),
  base: baseSchema,
  patch: patchSchema,
  rate: z.number().finite().positive().optional(),
});

const bodySchema = z.object({
  edits: z
    .array(editSchema)
    .max(SHEET_SAVE_CHUNK)
    .refine(
      (edits) => new Set(edits.map((edit) => edit.id)).size === edits.length,
      { message: 'Duplicate price ids' },
    ),
});

interface ParsedEdit {
  id: string;
  base: PriceBase;
  patch: PriceSheetPatch;
  rate?: number;
}

export interface PriceSheetSaveResult {
  saved: PriceWithOwner[];
  conflicts: PriceWithOwner[];
  missing: string[];
  saleInvalid: string[];
  choiceGone: string[];
}

function stripUndefined(patch: PriceSheetPatch): PriceSheetPatch {
  const clean: PriceSheetPatch = {};
  (Object.keys(patch) as Array<keyof PriceSheetPatch>).forEach((key) => {
    if (patch[key] !== undefined) {
      (clean as Record<string, unknown>)[key] = patch[key];
    }
  });
  return clean;
}

// Mirrors updatePrices's money projection so an invalid sale is reported
// per-row instead of failing the whole batch inside updatePrices.
function rowAfterPatch(
  current: PriceRowLike & { price: string },
  patch: PriceSheetPatch,
  rates: RateLike[],
): PriceRowLike {
  let priceInTmt = patch.priceInTmt ?? current.priceInTmt;
  let displayPriceTmt =
    patch.displayPriceTmt !== undefined
      ? patch.displayPriceTmt
      : current.displayPriceTmt;

  if (patch.dollarRateId !== undefined && patch.priceInTmt === undefined) {
    const target = rateForPrice({ dollarRateId: patch.dollarRateId }, rates);
    if (target != null) {
      const repriced = recomputedPriceFields(
        patch.price ?? current.price,
        target.rate,
      );
      if (repriced != null) {
        priceInTmt = repriced.priceInTmt;
        if (patch.displayPriceTmt === undefined) {
          displayPriceTmt = repriced.displayPriceTmt;
        }
      }
    }
  }

  return {
    priceInTmt,
    displayPriceTmt,
    salePriceTmt:
      patch.salePriceTmt !== undefined
        ? patch.salePriceTmt
        : current.salePriceTmt,
  };
}

// One save at a time, so the conflict check still holds when the rows are
// written. Production runs a single Next.js process.
let lastSave: Promise<unknown> = Promise.resolve();

function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const run = lastSave.then(task, task);
  lastSave = run.catch(() => undefined);
  return run;
}

async function handler(req: NextApiRequest, res: NextApiResponse<ResponseApi>) {
  addCors(res);
  if (req.method !== 'POST') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }

  const actor = await requireStaffBearerAuth(req, res);
  if (actor == null) return undefined;

  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ success: false, message: parsed.error.message });
  }

  const edits = parsed.data.edits as ParsedEdit[];
  if (edits.length === 0) {
    const data: PriceSheetSaveResult = {
      saved: [],
      conflicts: [],
      missing: [],
      saleInvalid: [],
      choiceGone: [],
    };
    return res.status(200).json({ success: true, message: 'Saved', data });
  }

  const saveEdits = async () => {
    const currentRows = (await dbClient.prices.findMany({
      where: { id: { in: edits.map((edit) => edit.id) } },
      include: PRODUCT_INCLUDE,
    })) as PriceWithOwner[];
    const currentById = new Map(currentRows.map((row) => [row.id, row]));

    const missing: string[] = [];
    const conflicts: PriceWithOwner[] = [];
    const saleInvalid: string[] = [];
    const choiceGone: string[] = [];
    const savedIds: string[] = [];
    const candidates: Array<{
      id: string;
      current: PriceWithOwner;
      patch: PriceSheetPatch;
      rate?: number;
    }> = [];

    edits.forEach(({ id, base, patch: rawPatch, rate }) => {
      const patch = stripUndefined(rawPatch);
      const row = currentById.get(id);
      if (row == null) {
        missing.push(id);
        return;
      }

      const currentBase = baseOf(row);
      if (isApplied(currentBase, patch)) {
        savedIds.push(id);
        return;
      }

      if (hasConflict(base, currentBase, patch)) {
        conflicts.push(row);
        return;
      }

      candidates.push({ id, current: row, patch, rate });
    });

    const needsRates = candidates.some(
      ({ patch, rate }) =>
        patch.dollarRateId != null ||
        rate !== undefined ||
        (patch.salePriceTmt != null &&
          patch.dollarRateId !== undefined &&
          patch.priceInTmt === undefined),
    );
    const categoryIds = [
      ...new Set(
        candidates
          .map(({ patch }) => patch.categoryId)
          .filter((id): id is string => id != null),
      ),
    ];

    const [rates, validCategories] = await Promise.all([
      needsRates
        ? dbClient.dollarRate.findMany({ where: { currency: 'TMT' } })
        : Promise.resolve<RateLike[]>([]),
      categoryIds.length > 0
        ? dbClient.category.findMany({
            where: { id: { in: categoryIds }, deletedAt: null },
            select: { id: true },
          })
        : Promise.resolve<Array<{ id: string }>>([]),
    ]);

    const validRateIds = new Set(rates.map((rate) => rate.id));
    const validCategoryIds = new Set(validCategories.map((cat) => cat.id));

    const toWrite: PriceEdit[] = [];
    candidates.forEach(({ id, current, patch, rate }) => {
      if (
        (patch.dollarRateId != null && !validRateIds.has(patch.dollarRateId)) ||
        (patch.categoryId != null && !validCategoryIds.has(patch.categoryId))
      ) {
        choiceGone.push(id);
        return;
      }

      if (rate !== undefined) {
        const effectiveRateId =
          patch.dollarRateId !== undefined
            ? patch.dollarRateId
            : current.dollarRateId;
        const currentRate = rateForPrice(
          { dollarRateId: effectiveRateId },
          rates,
        );
        if (currentRate == null || currentRate.rate !== rate) {
          conflicts.push(current);
          return;
        }
      }

      if (patch.salePriceTmt != null) {
        const after = rowAfterPatch(current, patch, rates);
        if (salePriceOf(after) == null) {
          saleInvalid.push(id);
          return;
        }
      }
      toWrite.push({ id, ...patch });
      savedIds.push(id);
    });

    if (toWrite.length > 0) {
      const { status, body } = await updatePrices(actor.userId, toWrite, res, {
        via: 'price-sheet',
      });
      if (status !== 200) return res.status(status).json(body);
    }

    let saved: PriceWithOwner[];
    if (toWrite.length > 0) {
      const reread = (await dbClient.prices.findMany({
        where: { id: { in: savedIds } },
        include: PRODUCT_INCLUDE,
      })) as PriceWithOwner[];
      const rereadById = new Map(reread.map((row) => [row.id, row]));
      saved = savedIds
        .map((id) => rereadById.get(id))
        .filter((row): row is PriceWithOwner => row != null);
    } else {
      saved = savedIds
        .map((id) => currentById.get(id))
        .filter((row): row is PriceWithOwner => row != null);
    }

    const data: PriceSheetSaveResult = {
      saved,
      conflicts,
      missing,
      saleInvalid,
      choiceGone,
    };
    return res.status(200).json({ success: true, message: 'Saved', data });
  };

  try {
    return await oneAtATime(saveEdits);
  } catch (error) {
    console.error(filepath, error);
    return res
      .status(500)
      .json({ success: false, message: SHEET_SERVER_ERROR });
  }
}

export default handler;
