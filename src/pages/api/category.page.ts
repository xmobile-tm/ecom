import { syncBrandProductCount } from '@/lib/brandProductCount';
import { writeCategoryWebp } from '@/lib/categoryImage';
import { recordCategoryDeleted } from '@/lib/categoryActivity';
import {
  categorySiblingOrderBy,
  collectActiveSubtreeCategoryIds,
} from '@/lib/categoryHierarchy';
import {
  CategoryEdit,
  CategoryWriteResult,
  createCategory,
  editCategory,
} from '@/lib/categoryWrites';
import dbClient from '@/lib/dbClient';
import { whereActiveCategory } from '@/lib/prismaActiveScope';
import { revalidateInBackground } from '@/lib/revalidate';
import { withSale } from '@/lib/saleProducts';
import {
  categoryRevalidationPaths,
  productRevalidationPaths,
} from '@/lib/revalidateTargets';
import { getPrice } from '@/pages/api/prices/index.page';
import addCors from '@/pages/api/utils/addCors';
import { requireStaffBearerAuth } from '@/pages/api/utils/staffAuth';
import { localeOptions } from '@/pages/lib/constants';
import { displayPriceOf } from '@/pages/lib/priceDisplay';
import { ExtendedCategory, ResponseApi } from '@/pages/lib/types';
import { sanitizeCategoryLocale } from '@/pages/lib/utils';
import fs from 'fs';
import multiparty from 'multiparty';
import { NextApiRequest, NextApiResponse } from 'next';

export const config = {
  api: {
    bodyParser: false,
  },
};

const filepath = 'src/pages/api/category.page.ts';

function parsePopularField(fields: {
  popular?: string[];
}): boolean | undefined {
  if (fields.popular == null || fields.popular.length === 0) {
    return undefined;
  }
  const v = String(fields.popular[0]).toLowerCase();
  if (['true', '1', 'on', 'yes'].includes(v)) return true;
  if (['false', '0', 'off', 'no', ''].includes(v)) return false;
  return undefined;
}

async function storeCategoryImage(uploadPath: string): Promise<string> {
  try {
    return await writeCategoryWebp(uploadPath);
  } catch (error) {
    // Best-effort: keep the upload as-is rather than failing the save.
    console.error(filepath, 'Failed to compress category image:', error);
    return uploadPath;
  }
}

export async function getCategory(
  categoryId?: string,
  categorySlug?: string,
): Promise<ExtendedCategory | null> {
  if (!categoryId && !categorySlug) return null;
  const category = await dbClient.category.findFirst({
    where: {
      ...(categorySlug ? { slug: categorySlug } : { id: categoryId }),
      deletedAt: null,
    },
    include: {
      products: {
        where: { deletedAt: null },
      },
      successorCategories: {
        where: { deletedAt: null },
        orderBy: categorySiblingOrderBy,
      },
    },
  });

  if (!category) return null;

  const categoryProductsWithPrices = await Promise.all(
    category.products.map(async (product) => {
      const productPrice = await getPrice(product.price as string);
      if (productPrice != null)
        product.price = `${product.price}{${displayPriceOf(productPrice)}}`;

      return product;
    }),
  );

  category.products = await withSale(categoryProductsWithPrices);

  return category;
}

async function recursivelyGetCategories(
  categories: ExtendedCategory[],
): Promise<ExtendedCategory[]> {
  const updatedCategories = await Promise.all(
    categories.map(async (category) => {
      const { successorCategories } =
        (await dbClient.category.findFirst({
          where: { id: category.id, deletedAt: null },
          include: {
            successorCategories: {
              where: { deletedAt: null },
              orderBy: categorySiblingOrderBy,
            },
          },
        })) || {};

      category.successorCategories = successorCategories;

      if (successorCategories && successorCategories.length > 0) {
        category.successorCategories =
          await recursivelyGetCategories(successorCategories);
      }

      return category;
    }),
  );

  return updatedCategories;
}

async function handleGetCategory(query: {
  categoryId?: string;
  categorySlug?: string;
  locale?: string | string[];
}): Promise<{ resp: ResponseApi; status: number }> {
  // Opt-in response localization: without a valid `locale`, responses keep the
  // raw multi-locale JSON blobs (admin edit flows depend on receiving them).
  const activeLocale =
    typeof query.locale === 'string' && localeOptions.includes(query.locale)
      ? query.locale
      : undefined;
  if (query.categoryId == null && query.categorySlug == null) {
    const categories = await dbClient.category.findMany({
      where: {
        predecessorId: null,
        ...whereActiveCategory,
      },
      orderBy: categorySiblingOrderBy,
    });
    const nestedCategories = await recursivelyGetCategories(categories);
    return {
      resp: {
        success: true,
        data: activeLocale
          ? nestedCategories.map((cat) =>
              sanitizeCategoryLocale(cat, activeLocale),
            )
          : nestedCategories,
      },
      status: 200,
    };
  }
  const category = await getCategory(
    query.categoryId as string,
    query.categorySlug as string,
  );
  return {
    resp: {
      success: true,
      data:
        activeLocale && category
          ? sanitizeCategoryLocale(category, activeLocale)
          : category,
    },
    status: 200,
  };
}

function handlePostCategory(
  req: NextApiRequest,
  res: NextApiResponse,
  userId: string | undefined,
): Promise<CategoryWriteResult> {
  const form = new multiparty.Form({
    uploadDir: process.env.CATEGORY_IMAGES_DIR,
  });
  return new Promise((resolve, reject) => {
    form.parse(req, async (err, fields, files) => {
      if (err) {
        console.error(filepath, err);
        resolve({ success: false, message: err.message, status: 500 });
        return;
      }
      const uploadPath = files.imageUrl?.[0].path;
      try {
        resolve(
          await createCategory(
            { userId },
            {
              name: fields.name?.[0] ?? '{}',
              predecessorId: fields.predecessorId?.[0],
              popular: parsePopularField(fields),
              image: async () =>
                uploadPath != null
                  ? storeCategoryImage(uploadPath)
                  : fields.imageUrl?.[0],
            },
            res,
          ),
        );
      } catch (error) {
        reject(error);
      }
    });
  });
}

function handleEditCategory(
  req: NextApiRequest,
  res: NextApiResponse,
  userId: string | undefined,
): Promise<CategoryWriteResult> {
  const { categoryId } = req.query;
  const form = new multiparty.Form({
    uploadDir: process.env.CATEGORY_IMAGES_DIR,
  });
  return new Promise((resolve, reject) => {
    form.parse(req, async (err, fields, files) => {
      if (err) {
        console.error(filepath, err);
        resolve({ success: false, message: err.message, status: 500 });
        return;
      }
      try {
        const edit: CategoryEdit = {
          popular: parsePopularField(fields),
          predecessorId: fields.predecessorId?.[0],
          image: async (existing) => {
            if (files.imageUrl?.length > 0) {
              if (existing.imgUrl != null && fs.existsSync(existing.imgUrl)) {
                fs.unlinkSync(existing.imgUrl);
              }
              return storeCategoryImage(files.imageUrl[0].path);
            }
            return fields.imageUrl?.length > 0 ? fields.imageUrl[0] : undefined;
          },
        };
        if (fields.name?.length > 0) edit.name = fields.name[0];
        resolve(
          await editCategory({ userId }, categoryId as string, edit, res),
        );
      } catch (error) {
        reject(error);
      }
    });
  });
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);
  const { method, query } = req;
  if (method === 'GET') {
    try {
      const { resp, status } = await handleGetCategory(query);
      return res.status(status).json(resp);
    } catch (error) {
      console.error(filepath, error);
      return res
        .status(500)
        .json({ success: false, message: "Couldn't get categories" });
    }
  } else if (method === 'POST') {
    const actor = await requireStaffBearerAuth(req, res);
    if (!actor) {
      return undefined;
    }
    try {
      const { status, success, data, message } = await handlePostCategory(
        req,
        res,
        actor.userId,
      );
      const retData: any = { success };
      if (message) retData.message = message;
      if (data) retData.data = data;
      return res.status(status).json(retData);
    } catch (error) {
      console.error(filepath, error);
      return res
        .status(500)
        .json({ success: false, message: "Couldn't create a new category" });
    }
  } else if (method === 'PUT') {
    const actor = await requireStaffBearerAuth(req, res);
    if (!actor) {
      return undefined;
    }
    const { categoryId } = query;
    if (categoryId == null) {
      console.error(filepath, `Category ID not provided. Method: ${method}`);
      return res
        .status(400)
        .json({ success: false, message: 'Category ID not provided' });
    }
    try {
      const { status, success, data, message } = await handleEditCategory(
        req,
        res,
        actor.userId,
      );
      const retData: any = { success };
      if (message) retData.message = message;
      if (data) retData.data = data;
      return res.status(status).json(retData);
    } catch (error) {
      console.error(filepath, error);
      return res
        .status(500)
        .json({ success: false, message: "Couldn't edit the category" });
    }
  } else if (method === 'DELETE') {
    const actor = await requireStaffBearerAuth(req, res);
    if (!actor) {
      return undefined;
    }
    const { categoryId } = query;
    if (categoryId == null) {
      console.error(filepath, `Category ID not provided. Method: ${method}`);
      return res
        .status(400)
        .json({ success: false, message: 'Category ID not provided' });
    }
    try {
      const subtreeIds = await collectActiveSubtreeCategoryIds(
        categoryId as string,
      );
      if (subtreeIds.length === 0) {
        return res.status(404).json({
          success: false,
          message: 'Category not found',
        });
      }

      const productsToSoftDelete = await dbClient.product.findMany({
        where: {
          categoryId: { in: subtreeIds },
          deletedAt: null,
        },
        select: { id: true, brandId: true },
      });

      // Read while the row is still active; the subtree lookups below are
      // unscoped by `deletedAt` and stay valid after the transaction.
      const parent = await dbClient.category.findUnique({
        where: { id: categoryId as string },
        select: { predecessorId: true, name: true },
      });

      const brandIds = new Set(
        productsToSoftDelete
          .map((p) => p.brandId)
          .filter((id): id is string => id != null),
      );

      const activeBanner = await dbClient.promoBanner.findFirst({
        where: {
          deletedAt: null,
          isActive: true,
          OR: [
            { redirectCategoryId: { in: subtreeIds } },
            {
              redirectProductId: {
                in: productsToSoftDelete.map((p) => p.id),
              },
            },
          ],
        },
        select: { id: true },
      });
      if (activeBanner) {
        return res
          .status(409)
          .json({ success: false, message: 'categoryHasActiveBanner' });
      }

      const now = new Date();

      await dbClient.$transaction(async (tx) => {
        await tx.product.updateMany({
          where: {
            categoryId: { in: subtreeIds },
            deletedAt: null,
          },
          data: { deletedAt: now, recommendedOrder: null, listingRank: null },
        });
        await tx.category.updateMany({
          where: { id: { in: subtreeIds } },
          data: { deletedAt: now },
        });
        await tx.cartItem.deleteMany({
          where: { productId: { in: productsToSoftDelete.map((p) => p.id) } },
        });
      });

      await Promise.all([...brandIds].map((bid) => syncBrandProductCount(bid)));

      recordCategoryDeleted(
        actor.userId,
        { id: categoryId as string, name: parent?.name ?? null },
        {
          subcategories: subtreeIds.length - 1,
          products: productsToSoftDelete.length,
        },
      );

      // The one place products are fanned out: a category delete soft-deletes
      // everything under it, and those product pages would otherwise keep
      // serving deleted products until the TTL expires.
      revalidateInBackground(res, async () => [
        ...(await categoryRevalidationPaths([
          ...subtreeIds,
          parent?.predecessorId,
        ])),
        ...(await productRevalidationPaths(
          productsToSoftDelete.map((p) => p.id),
        )),
      ]);

      return res.status(200).json({ success: true });
    } catch (error) {
      console.error(filepath, error);
      return res
        .status(500)
        .json({ success: false, message: "Couldn't delete the category" });
    }
  }

  console.error(`${filepath}: Method not allowed`);
  return res
    .status(405)
    .json({ success: false, message: 'Method not allowed' });
}
