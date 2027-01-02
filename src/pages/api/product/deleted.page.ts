import dbClient from '@/lib/dbClient';
import { PRODUCT_RESTORE } from '@/lib/suggestions/handlers/common';
import addCors from '@/pages/api/utils/addCors';
import { requireStaffBearerAuth } from '@/pages/api/utils/staffAuth';
import { ResponseApi } from '@/pages/lib/types';
import type { Prisma } from '@prisma/client';
import type { NextApiRequest, NextApiResponse } from 'next';

const filepath = 'src/pages/api/product/deleted.page.ts';

export const DELETED_PRODUCTS_PER_PAGE = 20;

/** Names are the raw multi-locale JSON strings; the screen picks the locale. */
export interface DeletedProductItem {
  id: string;
  name: string;
  imgUrl: string | null;
  deletedAt: string;
  category: {
    id: string;
    /** Names from the top category down to this one. */
    path: string[];
    /** Gone: a restore has to name another category. */
    deleted: boolean;
  };
  /** Null when the product has none: a restore has to name one. */
  brand: { id: string; name: string } | null;
  /** A Helper's restore that waits for approval. */
  waitingRestore: {
    suggestionId: string;
    authorId: string | null;
    authorName: string;
  } | null;
}

export interface DeletedProductList {
  products: DeletedProductItem[];
  total: number;
  page: number;
  hasMore: boolean;
}

/** The category's names, top first. */
async function categoryPaths() {
  // One small table, deleted categories included.
  const rows = await dbClient.category.findMany({
    select: { id: true, name: true, predecessorId: true, deletedAt: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return (id: string): DeletedProductItem['category'] => {
    const path: string[] = [];
    let row = byId.get(id);
    const deleted = row == null || row.deletedAt != null;
    while (row != null && path.length < 20) {
      path.unshift(row.name);
      row = row.predecessorId ? byId.get(row.predecessorId) : undefined;
    }
    return { id, path, deleted };
  };
}

async function listDeleted(page: number): Promise<DeletedProductList> {
  const where: Prisma.ProductWhereInput = { deletedAt: { not: null } };
  const [total, products, categoryOf] = await Promise.all([
    dbClient.product.count({ where }),
    dbClient.product.findMany({
      where,
      // A category delete stamps all its products with one time.
      orderBy: [{ deletedAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * DELETED_PRODUCTS_PER_PAGE,
      take: DELETED_PRODUCTS_PER_PAGE,
      select: {
        id: true,
        name: true,
        imgUrls: true,
        deletedAt: true,
        categoryId: true,
        brand: { select: { id: true, name: true } },
      },
    }),
    categoryPaths(),
  ]);
  const waiting = await dbClient.suggestion.findMany({
    where: {
      action: PRODUCT_RESTORE,
      itemId: { in: products.map((product) => product.id) },
      OR: [
        { status: 'APPLYING' },
        { status: 'WAITING', expiresAt: { gt: new Date() } },
      ],
    },
    select: { id: true, itemId: true, authorId: true, authorName: true },
  });
  const restores = new Map(waiting.map((row) => [row.itemId, row]));

  return {
    products: products.map((product) => {
      const restore = restores.get(product.id);
      return {
        id: product.id,
        name: product.name,
        imgUrl: product.imgUrls[0] ?? null,
        deletedAt: product.deletedAt!.toISOString(),
        category: categoryOf(product.categoryId),
        brand: product.brand,
        waitingRestore: restore
          ? {
              suggestionId: restore.id,
              authorId: restore.authorId,
              authorName: restore.authorName,
            }
          : null,
      };
    }),
    total,
    page,
    hasMore: page * DELETED_PRODUCTS_PER_PAGE < total,
  };
}

/** `GET /api/product/deleted?page=`: for Admin, Superuser and Helper. */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);
  if (req.method !== 'GET') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }
  if (!(await requireStaffBearerAuth(req, res))) return undefined;

  const page = Number(req.query.page ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > 1_000_000) {
    return res.status(400).json({ success: false, message: 'Invalid page' });
  }
  try {
    return res
      .status(200)
      .json({ success: true, data: await listDeleted(page) });
  } catch (error) {
    console.error(filepath, error);
    return res
      .status(500)
      .json({ success: false, message: "Couldn't get deleted products" });
  }
}
