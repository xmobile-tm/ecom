import { NextApiRequest, NextApiResponse } from 'next';
import { z } from 'zod';

import dbClient from '@/lib/dbClient';
import {
  MAX_PRICE_SHEET_ROWS,
  planPriceSheet,
  type PriceSheetAmounts,
  type PriceSheetChange,
  type PriceSheetError,
  type PriceSheetRow,
} from '@/lib/priceSheetPlan';
import { updatePrices } from '@/lib/priceWrites';
import { isHelperGrade } from '@/lib/roles';
import { priceSheetRequest } from '@/lib/suggestions/requests';
import addCors from '@/pages/api/utils/addCors';
import { sendForApproval } from '@/pages/api/utils/helperGate';
import { requireSuggesterBearerAuth } from '@/pages/api/utils/staffAuth';
import { ResponseApi } from '@/pages/lib/types';

const filepath = 'src/pages/api/prices/bulk.page.ts';

const rowSchema = z.object({
  row: z.number().int().nonnegative(),
  id: z.string().min(1),
  usd: z.string(),
  tmt: z.string(),
});

const bodySchema = z.object({
  dryRun: z.boolean(),
  rows: z.array(rowSchema).max(MAX_PRICE_SHEET_ROWS),
  // What the preview showed each changed price as, so apply can refuse rows
  // someone else edited in between.
  expected: z
    .array(z.object({ id: z.string(), usd: z.string(), tmt: z.string() }))
    .optional(),
});

export type PriceBulkBody = z.infer<typeof bodySchema>;

/** A change as the review screen gets it: no write payload. */
export type PriceBulkChange = Omit<PriceSheetChange, 'data' | 'pinned'>;

export interface PriceBulkPreview {
  changes: PriceBulkChange[];
  unchangedCount: number;
  errors: PriceSheetError[];
}

export interface PriceBulkApplied {
  updatedCount: number;
  errors: PriceSheetError[];
}

const sameAmounts = (a: PriceSheetAmounts, b: PriceSheetAmounts) =>
  a.usd === b.usd && a.tmt === b.tmt;

/**
 * The Prices tab of the bulk upload page. `dryRun: true` reports what the
 * uploaded rows would change and writes nothing; `dryRun: false` plans again
 * against the live rows, refuses the whole upload if any change no longer
 * starts from what the preview showed, and otherwise saves through
 * `updatePrices` — the same path as the update-prices page, so the activity
 * log, the products' cached prices and the page rebuilds all follow. A Helper
 * gets the same preview; their apply becomes one `price.edit` suggestion per
 * changed price, all in one group, and saves nothing.
 */
async function handler(req: NextApiRequest, res: NextApiResponse<ResponseApi>) {
  addCors(res);
  if (req.method !== 'POST') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }

  const actor = await requireSuggesterBearerAuth(req, res);
  if (actor == null) return undefined;

  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ success: false, message: parsed.error.message });
  }
  const { dryRun, rows, expected } = parsed.data;

  try {
    const [current, rates] = await Promise.all([
      dbClient.prices.findMany({
        where: { id: { in: [...new Set(rows.map((row) => row.id))] } },
        select: {
          id: true,
          name: true,
          price: true,
          priceInTmt: true,
          displayPriceTmt: true,
          salePriceTmt: true,
          outOfStockAt: true,
          dollarRateId: true,
        },
      }),
      dbClient.dollarRate.findMany({ where: { currency: 'TMT' } }),
    ]);
    const plan = planPriceSheet(
      // The schema requires every field; `strict: false` just leaves them
      // optional in the inferred type.
      rows as PriceSheetRow[],
      new Map(current.map((price) => [price.id, price])),
      rates,
    );

    if (dryRun || plan.errors.length > 0) {
      const data: PriceBulkPreview = {
        // The write payload stays on the server.
        changes: plan.changes.map(
          ({ id, row, name, from, to, bigChange, saleEnds }) => ({
            id,
            row,
            name,
            from,
            to,
            bigChange,
            saleEnds,
          }),
        ),
        unchangedCount: plan.unchangedCount,
        errors: plan.errors,
      };
      return res.status(200).json({ success: true, message: 'Preview', data });
    }

    // Every change must have been in the preview, starting from the same
    // figures. A row someone else edited since then — or one that only turns
    // into a change because they did — fails the whole upload, like the
    // Products tab: half of a reviewed batch is not what was approved.
    const expectedById = new Map(
      (expected ?? []).map(({ id, usd, tmt }) => [id, { usd, tmt }]),
    );
    const stale: PriceSheetError[] = plan.changes
      .filter((change) => {
        const previewed = expectedById.get(change.id);
        return previewed == null || !sameAmounts(previewed, change.from);
      })
      .map(({ row, name }) => ({ row, name, code: 'stale' }));
    if (stale.length > 0) {
      const data: PriceBulkApplied = { updatedCount: 0, errors: stale };
      return res.status(200).json({ success: true, message: 'Stale', data });
    }

    if (isHelperGrade(actor.grade)) {
      return await sendForApproval(res, actor.userId, async () =>
        priceSheetRequest(
          plan.changes,
          new Map(current.map((price) => [price.id, price])),
        ),
      );
    }

    if (plan.changes.length > 0) {
      const { status, body } = await updatePrices(
        actor.userId,
        plan.changes.map(({ id, data }) => ({ id, ...data })),
        res,
        { via: 'bulk-upload' },
      );
      if (status !== 200) return res.status(status).json(body);
    }

    const data: PriceBulkApplied = {
      updatedCount: plan.changes.length,
      errors: [],
    };
    return res.status(200).json({ success: true, message: 'Applied', data });
  } catch (error) {
    console.error(filepath, error);
    return res
      .status(500)
      .json({ success: false, message: (error as Error).message });
  }
}

export default handler;
