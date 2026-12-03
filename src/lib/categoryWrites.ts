import {
  recordCategoryCreated,
  recordCategoryUpdated,
} from '@/lib/categoryActivity';
import { nextSiblingSortOrder } from '@/lib/categoryHierarchy';
import dbClient from '@/lib/dbClient';
import { Revalidatable, revalidateInBackground } from '@/lib/revalidate';
import { categoryRevalidationPaths } from '@/lib/revalidateTargets';
import {
  POPULAR_CATEGORIES_SECTION_MAX,
  POPULAR_ROOT_LIMIT_CODE,
} from '@/pages/lib/popularCategoriesLayout';
import { slugify } from '@/pages/lib/utils';
import type { Category, Prisma } from '@prisma/client';

/**
 * Creating and editing categories, shared by `/api/category` (the admin form,
 * which parses its multipart body into these inputs) and the MCP tools. `res`
 * is only used to revalidate pages after the response (any `{ revalidate }`
 * will do); `activityMeta` is added to the activity log entry.
 */

/** Refusal messages other callers match on. The admin form shows them. */
export const CATEGORY_NOT_FOUND = 'Category not found';
export const PARENT_CATEGORY_NOT_FOUND = 'Parent category not found';
export const CATEGORY_SLUG_TAKEN =
  'A category with a similar name creates a duplicate URL. Please try another name.';
export const CATEGORY_PARENT_CYCLE =
  'A category cannot be moved inside itself or one of its subcategories.';

export type NewCategory = {
  /** The locale map as JSON, e.g. `{"en":"…","ru":"…"}`; `en` is required. */
  name: string;
  /** The parent category, or null/empty for a top-level one. */
  predecessorId?: string | null;
  popular?: boolean;
  /**
   * Stores the uploaded image and returns its path, or the pasted image URL.
   * Called only once every check has passed, so a refused create stores
   * nothing.
   */
  image?: () => Promise<string | undefined>;
};

export type CategoryWriteResult = {
  success: boolean;
  message?: string;
  status: number;
  data?: Category;
};

type CategoryWriteActor = {
  userId: string | undefined;
  activityMeta?: Prisma.InputJsonObject;
};

export async function createCategory(
  actor: CategoryWriteActor,
  input: NewCategory,
  res: Revalidatable,
): Promise<CategoryWriteResult> {
  const predId = input.predecessorId;
  if (predId) {
    const parent = await dbClient.category.findFirst({
      where: { id: predId, deletedAt: null },
    });
    if (!parent) {
      return {
        success: false,
        message: PARENT_CATEGORY_NOT_FOUND,
        status: 404,
      };
    }
  }

  const parsedName = JSON.parse(input.name || '{}');
  const categoryEnglishName = parsedName?.en;

  if (!categoryEnglishName || categoryEnglishName.trim() === '') {
    return { success: false, message: 'englishNameRequired', status: 400 };
  }

  const categorySlug = slugify(categoryEnglishName);
  if (!categorySlug) {
    return { success: false, message: 'invalidSlugError', status: 400 };
  }

  if (categorySlug.length > 80) {
    return { success: false, message: 'slugTooLongError', status: 400 };
  }

  const existingCategory = await dbClient.category.findUnique({
    where: { slug: categorySlug },
  });
  if (existingCategory) {
    return {
      success: false,
      message: CATEGORY_SLUG_TAKEN,
      status: 400,
    };
  }

  const predecessorKey = predId != null && predId !== '' ? predId : null;
  const { popular } = input;

  if (predecessorKey === null && popular === true) {
    const count = await dbClient.category.count({
      where: {
        predecessorId: null,
        deletedAt: null,
        popular: true,
      },
    });
    if (count >= POPULAR_CATEGORIES_SECTION_MAX) {
      return { success: false, message: POPULAR_ROOT_LIMIT_CODE, status: 400 };
    }
  }

  const sortOrder = await nextSiblingSortOrder(predecessorKey);

  const category = await dbClient.category.create({
    data: {
      name: input.name,
      slug: categorySlug,
      predecessorId: predecessorKey,
      sortOrder,
      imgUrl: input.image != null ? await input.image() : undefined,
      popular: popular ?? false,
    },
  });

  recordCategoryCreated(actor.userId, category, actor.activityMeta).catch(
    () => undefined,
  );
  // The parent's subcategory grid gained an entry. The new category's own
  // pages are included too: anything that probed this slug before the
  // category existed left behind a `notFound` entry, which both catalog
  // pages now cache for 600s. `unstable_onlyGenerated` skips the slug when
  // no such entry exists, so this costs nothing in the common case.
  revalidateInBackground(res, () =>
    categoryRevalidationPaths([category.id, category.predecessorId]),
  );

  return { success: true, data: category, status: 200 };
}

/** What an edit changes; a field left out stays as it is. */
export type CategoryEdit = {
  /** The locale map as JSON. The page address doesn't follow a rename. */
  name?: string;
  popular?: boolean;
  /** The new parent; empty or null moves it to the top level. */
  predecessorId?: string | null;
  /**
   * The new image path from the category as it is, or undefined to keep the
   * image. Called once the checks have passed.
   */
  image?: (existing: Category) => Promise<string | undefined>;
};

/**
 * Why `parentId` can't become `categoryId`'s parent, or null when it can: it
 * must be an active category, and not the category itself or one under it,
 * which would make a loop. Walks up from the new parent, one row per level.
 */
async function parentRefusal(
  categoryId: string,
  parentId: string,
): Promise<CategoryWriteResult | null> {
  const parent = await dbClient.category.findFirst({
    where: { id: parentId, deletedAt: null },
    select: { id: true, predecessorId: true },
  });
  if (parent == null) {
    return { success: false, message: PARENT_CATEGORY_NOT_FOUND, status: 404 };
  }
  const cycle = {
    success: false,
    message: CATEGORY_PARENT_CYCLE,
    status: 400,
  };
  const seen = new Set<string>();
  let current: { id: string; predecessorId: string | null } | null = parent;
  while (current != null) {
    if (current.id === categoryId) return cycle;
    // A loop already in the data: refuse rather than walk it forever.
    if (seen.has(current.id)) return cycle;
    seen.add(current.id);
    current =
      current.predecessorId == null
        ? null
        : await dbClient.category.findUnique({
            where: { id: current.predecessorId },
            select: { id: true, predecessorId: true },
          });
  }
  return null;
}

export async function editCategory(
  actor: CategoryWriteActor,
  categoryId: string,
  edit: CategoryEdit,
  res: Revalidatable,
): Promise<CategoryWriteResult> {
  const existingCat = await dbClient.category.findFirst({
    where: { id: categoryId, deletedAt: null },
  });
  if (!existingCat) {
    return { success: false, message: CATEGORY_NOT_FOUND, status: 404 };
  }

  const { popular } = edit;
  const predId = edit.predecessorId;

  const willBeAtRoot =
    predId !== undefined
      ? predId === '' || predId === null
      : existingCat.predecessorId === null;
  const isBecomingPopularAtRoot = popular === true && willBeAtRoot;

  if (isBecomingPopularAtRoot) {
    const count = await dbClient.category.count({
      where: {
        predecessorId: null,
        deletedAt: null,
        popular: true,
        NOT: { id: categoryId },
      },
    });
    if (count >= POPULAR_CATEGORIES_SECTION_MAX) {
      return { success: false, message: POPULAR_ROOT_LIMIT_CODE, status: 400 };
    }
  }

  const data: Partial<Category> = {};
  if (edit.name !== undefined) data.name = edit.name;
  if (popular !== undefined) data.popular = popular;

  if (predId !== undefined) {
    const predecessorKey = predId != null && predId !== '' ? predId : null;
    if (predecessorKey !== existingCat.predecessorId) {
      if (predecessorKey != null) {
        const refusal = await parentRefusal(categoryId, predecessorKey);
        if (refusal != null) return refusal;
      }
      data.predecessorId = predecessorKey;
      data.sortOrder = await nextSiblingSortOrder(predecessorKey);
    }
  }

  if (edit.image != null) {
    const imgUrl = await edit.image(existingCat);
    if (imgUrl !== undefined) data.imgUrl = imgUrl;
  }

  const category = await dbClient.category.update({
    where: { id: categoryId },
    data,
  });

  recordCategoryUpdated(
    actor.userId,
    existingCat,
    category,
    actor.activityMeta,
  ).catch(() => undefined);
  // Own pages, plus both parents' grids — deduped when nothing moved.
  // Product pages under this category carry its name in their breadcrumb
  // too, but that cascade is left to the TTL rather than fanned out here.
  revalidateInBackground(res, () =>
    categoryRevalidationPaths([
      category.id,
      category.predecessorId,
      existingCat.predecessorId,
    ]),
  );

  return { success: true, data: category, status: 200 };
}
