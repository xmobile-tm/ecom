import type { FieldChange } from '@/lib/adminActivity';
import { syncBrandProductCount } from '@/lib/brandProductCount';
import {
  recordCategoriesReordered,
  recordCategoryCreated,
  recordCategoryDeleted,
  recordCategoryUpdated,
} from '@/lib/categoryActivity';
import {
  categorySiblingOrderBy,
  collectActiveSubtreeCategoryIds,
  nextSiblingSortOrder,
} from '@/lib/categoryHierarchy';
import dbClient from '@/lib/dbClient';
import { Revalidatable, revalidateInBackground } from '@/lib/revalidate';
import {
  categoryRevalidationPaths,
  productRevalidationPaths,
} from '@/lib/revalidateTargets';
import { isBlankLocaleName, trimLocaleName } from '@/lib/trimName';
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
  /** Set when an approved suggestion is applied. */
  approval?: { nameChange?: FieldChange };
};

/** Whether no other top-level category can be marked popular. */
export async function popularRootLimitReached(
  categoryId?: string,
): Promise<boolean> {
  const count = await dbClient.category.count({
    where: {
      predecessorId: null,
      deletedAt: null,
      popular: true,
      ...(categoryId != null ? { NOT: { id: categoryId } } : {}),
    },
  });
  return count >= POPULAR_CATEGORIES_SECTION_MAX;
}

/**
 * Every refusal `createCategory` has, without writing anything, so a suggested
 * category can be checked before approval. `parentWaiting`: the parent is not
 * made yet, so it is not looked up.
 */
export async function checkNewCategory(
  input: Pick<NewCategory, 'name' | 'predecessorId' | 'popular'>,
  { parentWaiting = false }: { parentWaiting?: boolean } = {},
): Promise<
  | { ok: false; refusal: CategoryWriteResult }
  | {
      ok: true;
      name: string;
      slug: string;
      predecessorId: string | null;
      popular: boolean;
    }
> {
  const refuse = (message: string, status = 400) => ({
    ok: false as const,
    refusal: { success: false, message, status },
  });
  const predId = input.predecessorId;
  if (predId && !parentWaiting) {
    const parent = await dbClient.category.findFirst({
      where: { id: predId, deletedAt: null },
    });
    if (!parent) return refuse(PARENT_CATEGORY_NOT_FOUND, 404);
  }

  const name = trimLocaleName(input.name || '{}');
  const categoryEnglishName = JSON.parse(name)?.en;

  if (!categoryEnglishName) return refuse('englishNameRequired');

  const categorySlug = slugify(categoryEnglishName);
  if (!categorySlug) return refuse('invalidSlugError');
  if (categorySlug.length > 80) return refuse('slugTooLongError');

  const existingCategory = await dbClient.category.findUnique({
    where: { slug: categorySlug },
  });
  if (existingCategory) return refuse(CATEGORY_SLUG_TAKEN);

  const predecessorKey = predId != null && predId !== '' ? predId : null;
  // Only a top-level category can be popular.
  const popular = predecessorKey === null && input.popular === true;

  if (popular && (await popularRootLimitReached())) {
    return refuse(POPULAR_ROOT_LIMIT_CODE);
  }

  return {
    ok: true as const,
    name,
    slug: categorySlug,
    predecessorId: predecessorKey,
    popular,
  };
}

export async function createCategory(
  actor: CategoryWriteActor,
  input: NewCategory,
  res: Revalidatable,
): Promise<CategoryWriteResult> {
  const checked = await checkNewCategory(input);
  if (checked.ok === false) return checked.refusal;
  const { name, slug, predecessorId: predecessorKey, popular } = checked;

  const sortOrder = await nextSiblingSortOrder(predecessorKey);

  const category = await dbClient.category.create({
    data: {
      name,
      slug,
      predecessorId: predecessorKey,
      sortOrder,
      imgUrl: input.image != null ? await input.image() : undefined,
      popular,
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
   * The new image path from the category as it is, null to clear the image,
   * or undefined to keep it. Called once the checks have passed.
   */
  image?: (existing: Category) => Promise<string | null | undefined>;
};

/**
 * Why `parentId` can't become `categoryId`'s parent, or null when it can: it
 * must be an active category, and not the category itself or one under it,
 * which would make a loop. Walks up from the new parent, one row per level.
 */
export async function categoryParentRefusal(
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

  let { popular } = edit;
  const predId = edit.predecessorId;

  const willBeAtRoot =
    predId !== undefined
      ? predId === '' || predId === null
      : existingCat.predecessorId === null;
  // A flag a nested category still carries, now coming to the top level.
  const arrivingPopular =
    willBeAtRoot && existingCat.predecessorId !== null && existingCat.popular;

  if (!willBeAtRoot) {
    // Only a top-level category counts as popular, so a move under another one
    // clears the flag, whatever the form's hidden checkbox says.
    if (predId != null && predId !== existingCat.predecessorId) popular = false;
  } else if (
    (popular === true || (arrivingPopular && popular === undefined)) &&
    (await popularRootLimitReached(categoryId))
  ) {
    // With the limit full, an old flag is dropped; a new one is refused.
    if (!arrivingPopular) {
      return { success: false, message: POPULAR_ROOT_LIMIT_CODE, status: 400 };
    }
    popular = false;
  }

  const data: Partial<Category> = {};
  if (edit.name !== undefined) {
    if (isBlankLocaleName(edit.name)) {
      return { success: false, message: 'englishNameRequired', status: 400 };
    }
    data.name = trimLocaleName(edit.name);
  }
  if (popular !== undefined) data.popular = popular;

  if (predId !== undefined) {
    const predecessorKey = predId != null && predId !== '' ? predId : null;
    if (predecessorKey !== existingCat.predecessorId) {
      if (predecessorKey != null) {
        const refusal = await categoryParentRefusal(categoryId, predecessorKey);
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
    actor.approval?.nameChange,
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

/** Refusal codes of the order and delete writes, matched by their callers. */
export const CATEGORY_ORDER_STALE = 'categoryOrderStale';
export const CATEGORY_HAS_ACTIVE_BANNER = 'categoryHasActiveBanner';

/**
 * Puts a category's subcategories (or the top-level categories, for a null
 * `parentId`) in the order given, which must name each of them exactly once:
 * a list made before one was added or moved is refused rather than guessed at.
 */
export async function reorderCategories(
  actor: CategoryWriteActor,
  parentId: string | null,
  orderedIds: string[],
  res: Revalidatable,
): Promise<CategoryWriteResult & { changed?: boolean }> {
  if (parentId != null) {
    const parent = await dbClient.category.findFirst({
      where: { id: parentId, deletedAt: null },
      select: { id: true },
    });
    if (parent == null) {
      return { success: false, message: CATEGORY_NOT_FOUND, status: 404 };
    }
  }
  const siblings = await dbClient.category.findMany({
    where: { predecessorId: parentId, deletedAt: null },
    orderBy: categorySiblingOrderBy,
    select: { id: true, sortOrder: true },
  });
  const current = new Map(siblings.map((row) => [row.id, row.sortOrder]));
  if (
    orderedIds.length !== current.size ||
    new Set(orderedIds).size !== orderedIds.length ||
    orderedIds.some((id) => !current.has(id))
  ) {
    return { success: false, message: CATEGORY_ORDER_STALE, status: 409 };
  }
  const moved = orderedIds.flatMap((id, sortOrder) =>
    current.get(id) === sortOrder ? [] : [{ id, sortOrder }],
  );
  if (moved.length === 0) return { success: true, status: 200, changed: false };
  await dbClient.$transaction(
    moved.map(({ id, sortOrder }) =>
      dbClient.category.update({ where: { id }, data: { sortOrder } }),
    ),
  );
  recordCategoriesReordered(actor.userId, parentId, actor.activityMeta).catch(
    () => undefined,
  );
  // Only the parent's grid shows the order. The top level lives on the
  // server-rendered home page, so it resolves to nothing.
  revalidateInBackground(res, () => categoryRevalidationPaths([parentId]));
  return { success: true, status: 200, changed: true };
}

/** What deleting a category takes with it, worked out before anything goes. */
export type CategoryDeletePlan = {
  category: { id: string; name: string; predecessorId: string | null };
  /** The category and every active one under it. */
  subtreeIds: string[];
  products: { id: string; brandId: string | null }[];
  /** An active promo banner leads into the subtree, which blocks the delete. */
  blockedByBanner: boolean;
};

export async function categoryDeletePlan(
  categoryId: string,
): Promise<CategoryDeletePlan | null> {
  const category = await dbClient.category.findFirst({
    where: { id: categoryId, deletedAt: null },
    select: { id: true, name: true, predecessorId: true },
  });
  if (category == null) return null;
  const subtreeIds = await collectActiveSubtreeCategoryIds(categoryId);
  const products = await dbClient.product.findMany({
    where: { categoryId: { in: subtreeIds }, deletedAt: null },
    select: { id: true, brandId: true },
    orderBy: { id: 'asc' },
  });
  const activeBanner = await dbClient.promoBanner.findFirst({
    where: {
      deletedAt: null,
      isActive: true,
      OR: [
        { redirectCategoryId: { in: subtreeIds } },
        { redirectProductId: { in: products.map((p) => p.id) } },
      ],
    },
    select: { id: true },
  });
  return {
    category,
    subtreeIds,
    products,
    blockedByBanner: activeBanner != null,
  };
}

/**
 * Soft-deletes a category with everything under it: its subcategories, their
 * products, and those products' cart lines. `guard` sees the plan as it is
 * now and may refuse it, e.g. when it no longer matches what someone
 * confirmed.
 */
export async function deleteCategoryTree(
  actor: CategoryWriteActor,
  categoryId: string,
  res: Revalidatable,
  guard?: (plan: CategoryDeletePlan) => CategoryWriteResult | null,
): Promise<CategoryWriteResult & { plan?: CategoryDeletePlan }> {
  const plan = await categoryDeletePlan(categoryId);
  if (plan == null) {
    return { success: false, message: CATEGORY_NOT_FOUND, status: 404 };
  }
  if (plan.blockedByBanner) {
    return { success: false, message: CATEGORY_HAS_ACTIVE_BANNER, status: 409 };
  }
  const refusal = guard?.(plan);
  if (refusal != null) return { ...refusal, plan };
  const { subtreeIds, products } = plan;
  const productIds = products.map((p) => p.id);
  const now = new Date();

  await dbClient.$transaction(async (tx) => {
    await tx.product.updateMany({
      where: { categoryId: { in: subtreeIds }, deletedAt: null },
      data: { deletedAt: now, recommendedOrder: null, listingRank: null },
    });
    await tx.category.updateMany({
      where: { id: { in: subtreeIds } },
      data: { deletedAt: now },
    });
    await tx.cartItem.deleteMany({ where: { productId: { in: productIds } } });
  });

  const brandIds = new Set(
    products.map((p) => p.brandId).filter((id): id is string => id != null),
  );
  await Promise.all([...brandIds].map((bid) => syncBrandProductCount(bid)));

  recordCategoryDeleted(
    actor.userId,
    plan.category,
    { subcategories: subtreeIds.length - 1, products: products.length },
    actor.activityMeta,
  );

  // The one place products are fanned out: a category delete soft-deletes
  // everything under it, and those product pages would otherwise keep
  // serving deleted products until the TTL expires.
  revalidateInBackground(res, async () => [
    ...(await categoryRevalidationPaths([
      ...subtreeIds,
      plan.category.predecessorId,
    ])),
    ...(await productRevalidationPaths(productIds)),
  ]);

  return { success: true, status: 200, plan };
}
