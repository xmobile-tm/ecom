import {
  deleteUnusedCategoryImage,
  writeCategoryWebp,
} from '@/lib/categoryImage';
import { categorySiblingOrderBy } from '@/lib/categoryHierarchy';
import {
  CategoryEdit,
  CategoryWriteResult,
  createCategory,
  deleteCategoryTree,
  editCategory,
} from '@/lib/categoryWrites';
import dbClient from '@/lib/dbClient';
import { whereActiveCategory } from '@/lib/prismaActiveScope';
import { isHelperGrade } from '@/lib/roles';
import { withSale } from '@/lib/saleProducts';
import {
  categoryCreateRequest,
  categoryDeleteRequest,
  categoryEditRequest,
} from '@/lib/suggestions/requests';
import { getPrice } from '@/pages/api/prices/index.page';
import addCors from '@/pages/api/utils/addCors';
import {
  readHelperPictureForm,
  sendForApproval,
} from '@/pages/api/utils/helperGate';
import { requireSuggesterBearerAuth } from '@/pages/api/utils/staffAuth';
import { localeOptions } from '@/pages/lib/constants';
import { displayPriceOf } from '@/pages/lib/priceDisplay';
import { ExtendedCategory, ResponseApi } from '@/pages/lib/types';
import { sanitizeCategoryLocale } from '@/pages/lib/utils';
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
      // The image this save takes off the category, if any.
      let removed: string | null = null;
      try {
        const edit: CategoryEdit = {
          popular: parsePopularField(fields),
          predecessorId: fields.predecessorId?.[0],
          image: async (existing) => {
            if (files.imageUrl?.length > 0) {
              removed = existing.imgUrl;
              return storeCategoryImage(files.imageUrl[0].path);
            }
            // An empty value removes the image; no value keeps it.
            if (fields.imageUrl?.[0] === '') {
              removed = existing.imgUrl;
              return null;
            }
            return fields.imageUrl?.[0];
          },
        };
        if (fields.name?.length > 0) edit.name = fields.name[0];
        const result = await editCategory(
          { userId },
          categoryId as string,
          edit,
          res,
        );
        // Only once saved: the file stays if another category still uses it.
        if (result.success && removed != null) {
          await deleteUnusedCategoryImage(removed);
        }
        resolve(result);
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
    const actor = await requireSuggesterBearerAuth(req, res);
    if (!actor) {
      return undefined;
    }
    // A HELPER's new category waits for approval.
    if (isHelperGrade(actor.grade)) {
      return sendForApproval(res, actor.userId, () =>
        readHelperPictureForm(req, (form) =>
          categoryCreateRequest(form, actor.userId!),
        ),
      );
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
    const actor = await requireSuggesterBearerAuth(req, res);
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
    // A HELPER's edit waits for approval.
    if (isHelperGrade(actor.grade)) {
      return sendForApproval(res, actor.userId, () =>
        readHelperPictureForm(req, (form) =>
          categoryEditRequest(categoryId, form, actor.userId!),
        ),
      );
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
    const actor = await requireSuggesterBearerAuth(req, res);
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
    // A HELPER's delete waits for approval.
    if (isHelperGrade(actor.grade)) {
      return sendForApproval(res, actor.userId, () =>
        categoryDeleteRequest(categoryId, actor.userId!),
      );
    }
    try {
      const result = await deleteCategoryTree(
        { userId: actor.userId },
        categoryId as string,
        res,
      );
      if (!result.success) {
        return res
          .status(result.status)
          .json({ success: false, message: result.message });
      }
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
