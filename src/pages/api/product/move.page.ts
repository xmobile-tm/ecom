import { categoryLabel } from '@/lib/categoryActivity';
import { CATEGORY_NOT_FOUND } from '@/lib/categoryWrites';
import dbClient from '@/lib/dbClient';
import { editProduct } from '@/lib/productWrites';
import { queuedRevalidator } from '@/lib/revalidate';
import { isHelperGrade } from '@/lib/roles';
import { productMoveRequest } from '@/lib/suggestions/requests';
import addCors from '@/pages/api/utils/addCors';
import { sendForApproval } from '@/pages/api/utils/helperGate';
import { requireSuggesterBearerAuth } from '@/pages/api/utils/staffAuth';
import type { ResponseApi } from '@/pages/lib/types';
import type { NextApiRequest, NextApiResponse } from 'next';
import { z } from 'zod';

const filepath = 'src/pages/api/product/move.page.ts';

/** The most one request takes, as the MCP tool does. */
export const MAX_PRODUCTS_PER_MOVE = 50;

const bodySchema = z
  .object({
    productIds: z.array(z.string().min(1)).min(1).max(MAX_PRODUCTS_PER_MOVE),
    categoryId: z.string().min(1),
  })
  .strict();

export interface ProductMoveResult {
  id: string;
  /** The raw multi-locale name; null when the product is not found. */
  name: string | null;
  result: 'moved' | 'unchanged' | 'notFound' | 'refused';
  reason?: string;
}

async function moveProducts(
  { productIds, categoryId }: z.infer<typeof bodySchema>,
  userId: string,
  res: NextApiResponse,
): Promise<ProductMoveResult[]> {
  const ids = [...new Set(productIds)];
  const products = await dbClient.product.findMany({
    where: { id: { in: ids }, deletedAt: null },
    select: { id: true, name: true, categoryId: true },
  });
  const byId = new Map(products.map((product) => [product.id, product]));
  // Each page the moves share is rendered once.
  const revalidator = queuedRevalidator(res);
  const results: ProductMoveResult[] = [];
  try {
    // One at a time: each save is a transaction of its own, and the VM is small.
    // eslint-disable-next-line no-restricted-syntax
    for (const id of ids) {
      const product = byId.get(id);
      const name = product ? categoryLabel(product.name) : null;
      if (product == null) {
        results.push({ id, name, result: 'notFound' });
      } else if (product.categoryId === categoryId) {
        results.push({ id, name, result: 'unchanged' });
      } else {
        // eslint-disable-next-line no-await-in-loop
        const saved = await editProduct(
          { userId },
          id,
          { categoryId },
          revalidator,
        );
        results.push(
          saved.success
            ? { id, name, result: 'moved' }
            : { id, name, result: 'refused', reason: saved.message },
        );
      }
    }
  } finally {
    revalidator.start();
  }
  return results;
}

/**
 * `POST { productIds, categoryId }`: moves several products into one category.
 * Admin and Superuser move them at once; a Helper's become suggestions.
 */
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
  try {
    const actor = await requireSuggesterBearerAuth(req, res);
    if (!actor) return undefined;
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid request' });
    }
    const { productIds, categoryId } = parsed.data;

    if (isHelperGrade(actor.grade)) {
      return await sendForApproval(res, actor.userId, () =>
        productMoveRequest(productIds, categoryId, actor.userId),
      );
    }

    const category = await dbClient.category.findFirst({
      where: { id: categoryId, deletedAt: null },
      select: { id: true },
    });
    if (category == null) {
      return res
        .status(404)
        .json({ success: false, message: CATEGORY_NOT_FOUND });
    }
    const results = await moveProducts(parsed.data, actor.userId, res);
    return res.status(200).json({ success: true, data: { results } });
  } catch (error) {
    console.error(filepath, error);
    return res
      .status(500)
      .json({ success: false, message: "Couldn't move the products" });
  }
}
