import { restoreProduct } from '@/lib/productWrites';
import { isHelperGrade } from '@/lib/roles';
import { productRestoreRequest } from '@/lib/suggestions/requests';
import addCors from '@/pages/api/utils/addCors';
import { sendForApproval } from '@/pages/api/utils/helperGate';
import { requireSuggesterBearerAuth } from '@/pages/api/utils/staffAuth';
import { ResponseApi } from '@/pages/lib/types';
import type { NextApiRequest, NextApiResponse } from 'next';
import { z } from 'zod';

const filepath = 'src/pages/api/product/restore.page.ts';

/** An empty category or brand means "the one the product had". */
const optionalId = z
  .string()
  .max(64)
  .nullish()
  .transform((id) => id || undefined);

const bodySchema = z.object({
  productId: z.string().min(1).max(64),
  categoryId: optionalId,
  brandId: optionalId,
});

/** `POST /api/product/restore`: brings a deleted product back. */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);
  if (req.method !== 'POST') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }
  const actor = await requireSuggesterBearerAuth(req, res);
  if (!actor) return undefined;

  const body = bodySchema.safeParse(req.body);
  if (!body.success) {
    return res.status(400).json({ success: false, message: 'Invalid request' });
  }
  const { productId, categoryId, brandId } = body.data;

  // A HELPER's restore waits for approval.
  if (isHelperGrade(actor.grade)) {
    return sendForApproval(res, actor.userId, () =>
      productRestoreRequest({ productId, categoryId, brandId }),
    );
  }

  try {
    const result = await restoreProduct(
      { userId: actor.userId },
      productId,
      { categoryId, brandId },
      res,
    );
    return res
      .status(result.status)
      .json(
        result.success
          ? { success: true }
          : { success: false, message: result.message },
      );
  } catch (error) {
    console.error(filepath, error);
    return res
      .status(500)
      .json({ success: false, message: "Couldn't restore the product" });
  }
}
