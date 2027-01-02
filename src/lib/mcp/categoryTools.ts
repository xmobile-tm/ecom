import crypto from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';

import {
  CategoryImageError,
  deleteUnusedCategoryImage,
  RemovedCategoryImage,
  storeCategoryImageBytes,
} from '@/lib/categoryImage';
import { categoryLabel } from '@/lib/categoryActivity';
import {
  CATEGORY_NOT_FOUND,
  CategoryDeletePlan,
  categoryDeletePlan,
  deleteCategoryTree,
  editCategory,
  reorderCategories,
} from '@/lib/categoryWrites';
import { categorySiblingOrderBy } from '@/lib/categoryHierarchy';
import dbClient from '@/lib/dbClient';
import {
  actorOf,
  afterWrite,
  categoryPaths,
  destroys,
  idJson,
  idSchema,
  invocation,
  overwrites,
  parseLocaleText,
  readOnly,
  refused,
  unchanged,
} from '@/lib/mcp/catalogKit';
import {
  ChatFile,
  downloadChatFile,
  fileParamJson,
  fileParamSchema,
} from '@/lib/mcp/chatFiles';
import {
  Content,
  jsonResult,
  ToolContext,
  ToolDefinition,
  ToolError,
  ToolResult,
} from '@/lib/mcp/toolKit';
import { sniffImageFormat } from '@/lib/productImages';
import { whereActiveProduct } from '@/lib/prismaActiveScope';
import {
  getAbsoluteCategoryMediaUrl,
  getBasename,
  isRemoteImageUrl,
} from '@/pages/lib/mediaUrls';
import { POPULAR_CATEGORIES_SECTION_MAX } from '@/pages/lib/popularCategoriesLayout';
import type { Category } from '@prisma/client';
import { z } from 'zod';

/**
 * The tools that manage categories beyond creating and renaming them (those
 * are in `catalogTools.ts`): reading one, moving and ordering them, the
 * popular flag, the image, and deleting one with everything under it. Each
 * change goes through `categoryWrites`, like the admin panel's.
 */

// ---------------------------------------------------------------------------
// Shared pieces

const categorySelect = {
  id: true,
  slug: true,
  name: true,
  predecessorId: true,
  popular: true,
  imgUrl: true,
} as const;

type CategoryRow = Pick<Category, keyof typeof categorySelect>;

async function activeCategoryRow(categoryId: string): Promise<CategoryRow> {
  const category = await dbClient.category.findFirst({
    where: { id: categoryId, deletedAt: null },
    select: categorySelect,
  });
  if (category == null) refused(CATEGORY_NOT_FOUND);
  return category;
}

async function children(parentId: string | null) {
  const rows = await dbClient.category.findMany({
    where: { predecessorId: parentId, deletedAt: null },
    orderBy: categorySiblingOrderBy,
    select: { id: true, name: true },
  });
  return rows.map((row, index) => ({
    position: index + 1,
    categoryId: row.id,
    name: categoryLabel(row.name),
  }));
}

function imageUrl(ctx: ToolContext, stored: string | null): string | null {
  if (stored == null) return null;
  return getAbsoluteCategoryMediaUrl(ctx.origin, stored) ?? stored;
}

/** A category as the tools show it after a change, with its path. */
async function categoryView(ctx: ToolContext, category: CategoryRow) {
  const pathOf = await categoryPaths([category.id, category.predecessorId]);
  return {
    categoryId: category.id,
    name: parseLocaleText(category.name),
    path: pathOf(category.id),
    parentId: category.predecessorId,
    parentPath: pathOf(category.predecessorId),
    popular: category.popular,
    imageUrl: imageUrl(ctx, category.imgUrl),
    pageUrl: `${ctx.origin}/category/${encodeURIComponent(category.slug)}`,
  };
}

const categoryAfterWrite = (ctx: ToolContext, categoryId: string) =>
  afterWrite(async () =>
    categoryView(
      ctx,
      await dbClient.category.findUniqueOrThrow({
        where: { id: categoryId },
        select: categorySelect,
      }),
    ),
  );

/** Larger files are left out of a reply rather than sent whole. */
const MAX_PREVIEW_BYTES = 1024 * 1024;

/**
 * The category's image as a preview, read from disk: /media serves category
 * images by base name from CATEGORY_IMAGES_DIR, so that is where it is read.
 */
async function categoryPreview(stored: string | null): Promise<Content | null> {
  const dir = process.env.CATEGORY_IMAGES_DIR;
  if (stored == null || isRemoteImageUrl(stored) || !dir) return null;
  const name = getBasename(stored);
  if (name === '') return null;
  let bytes: Buffer;
  try {
    const file = path.join(dir, name);
    if ((await fs.stat(file)).size > MAX_PREVIEW_BYTES) return null;
    bytes = await fs.readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error('[mcp] could not read a category preview', error);
    }
    return null;
  }
  const format = sniffImageFormat(bytes);
  if (format == null) return null;
  return {
    type: 'image',
    data: bytes.toString('base64'),
    mimeType: `image/${format}`,
  };
}

/** What became of a replaced or removed image's file. */
const REMOVED_IMAGE_NOTE: Record<RemovedCategoryImage, string> = {
  deleted: 'The old image file was deleted from the server.',
  'in use': 'The old image file was kept, because another category uses it.',
  external: 'The old image was an external link, so there was no file.',
  failed:
    'The old image file could not be deleted from the server; the error was logged for the xmobile team.',
};

/**
 * Ties a delete to the preview it was confirmed from: a hash of what it
 * would take, so if a subcategory or product joined or left since, the delete
 * is refused and the AI shows the user the new preview. Not a secret, only a
 * check that nothing changed in between.
 */
function confirmCodeOf(plan: CategoryDeletePlan): string {
  const parts = [
    plan.category.id,
    ...[...plan.subtreeIds].sort(),
    '|',
    ...plan.products.map((product) => product.id).sort(),
  ];
  return crypto
    .createHash('sha256')
    .update(parts.join(','))
    .digest('hex')
    .slice(0, 12);
}

const PREVIEW_LIST = 20;

/** The guard's refusal when the plan no longer matches the confirmCode. */
const STALE_CONFIRM_CODE = 'staleConfirmCode';

async function deletePreview(plan: CategoryDeletePlan) {
  const [subcategories, products, pathOf] = await Promise.all([
    dbClient.category.findMany({
      where: {
        id: { in: plan.subtreeIds.filter((id) => id !== plan.category.id) },
      },
      select: { name: true },
      take: PREVIEW_LIST,
    }),
    dbClient.product.findMany({
      where: { id: { in: plan.products.map((product) => product.id) } },
      select: { name: true },
      orderBy: { name: 'asc' },
      take: PREVIEW_LIST,
    }),
    categoryPaths([plan.category.id]),
  ]);
  return {
    categoryId: plan.category.id,
    path: pathOf(plan.category.id),
    subcategoryCount: plan.subtreeIds.length - 1,
    subcategories: subcategories.map((row) => categoryLabel(row.name)),
    productCount: plan.products.length,
    products: products.map((row) => categoryLabel(row.name)),
    blockedByBanner: plan.blockedByBanner,
  };
}

// ---------------------------------------------------------------------------
// Arguments

const categoryIdArgs = z.object({ categoryId: idSchema }).strict();

const moveArgs = z
  .object({ categoryId: idSchema, parentCategoryId: idSchema.nullable() })
  .strict();

const reorderArgs = z
  .object({
    parentCategoryId: idSchema.nullable(),
    categoryIds: z.array(idSchema).min(1).max(500),
  })
  .strict();

const popularArgs = z
  .object({ categoryId: idSchema, popular: z.boolean() })
  .strict();

const setImageArgs = z
  .object({ categoryId: idSchema, image: fileParamSchema })
  .strict();

const deleteArgs = z
  .object({
    categoryId: idSchema,
    confirmCode: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

const parentJson = {
  type: ['string', 'null'],
  description:
    'The parent category id from list_categories, or null for the top level.',
};

// ---------------------------------------------------------------------------
// Tools

/**
 * Stores the image first, then points the category at it. Up to the save
 * nothing refers to the new file, so it is deleted again if the save fails.
 */
async function storeAndSetImage(
  ctx: ToolContext,
  categoryId: string,
  file: ChatFile,
): Promise<{ old: string | null }> {
  const bytes = await downloadChatFile(file);
  let stored: string;
  try {
    stored = await storeCategoryImageBytes(bytes);
  } catch (error) {
    if (error instanceof CategoryImageError) throw new ToolError(error.message);
    throw error;
  }
  let old: string | null = null;
  try {
    const result = await editCategory(
      actorOf(ctx),
      categoryId,
      {
        image: async (existing) => {
          old = existing.imgUrl;
          return stored;
        },
      },
      ctx.res,
    );
    if (!result.success) refused(result.message);
  } catch (error) {
    await fs.rm(stored, { force: true }).catch(() => undefined);
    throw error;
  }
  return { old };
}

export const categoryTools: ToolDefinition[] = [
  {
    name: 'get_category',
    title: 'Get category details',
    description:
      'A category with its names in every language, its path, its subcategories in display order, how many products it holds, whether it is popular, and a preview of its image. Use it before changing a category.',
    inputSchema: {
      type: 'object',
      properties: {
        categoryId: idJson('The category id from list_categories.'),
      },
      required: ['categoryId'],
      additionalProperties: false,
    },
    annotations: readOnly,
    meta: invocation('Loading the category…', 'Loaded the category'),
    parse: (args) => categoryIdArgs.parse(args),
    run: async (ctx, { categoryId }: z.infer<typeof categoryIdArgs>) => {
      const category = await activeCategoryRow(categoryId);
      const [view, subcategories, productCount, preview] = await Promise.all([
        categoryView(ctx, category),
        children(category.id),
        dbClient.product.count({
          where: { categoryId: category.id, ...whereActiveProduct },
        }),
        categoryPreview(category.imgUrl),
      ]);
      const result = jsonResult(
        `Category "${view.name.en ?? view.path ?? categoryId}".${preview != null ? ' Its image follows.' : ''}`,
        { ...view, productCount, subcategories },
      );
      if (preview != null) result.content.push(preview);
      return result;
    },
  },
  {
    name: 'move_category',
    scope: 'catalog.categories.move',
    title: 'Move category',
    description:
      'Move a category, with everything under it, into another category, or to the top level with parentCategoryId null. It goes last among its new siblings. A category cannot go inside itself or one of its own subcategories.',
    inputSchema: {
      type: 'object',
      properties: {
        categoryId: idJson('The category to move, from list_categories.'),
        parentCategoryId: parentJson,
      },
      required: ['categoryId', 'parentCategoryId'],
      additionalProperties: false,
    },
    annotations: overwrites,
    meta: invocation('Moving the category…', 'Category moved'),
    parse: (args) => moveArgs.parse(args),
    run: async (ctx, args: z.infer<typeof moveArgs>) => {
      const category = await activeCategoryRow(args.categoryId);
      if (category.predecessorId === args.parentCategoryId) {
        return unchanged(
          'the category is already there.',
          await categoryView(ctx, category),
        );
      }
      // editCategory refuses a parent that is missing, deleted, or the
      // category itself or one under it.
      const result = await editCategory(
        actorOf(ctx),
        category.id,
        { predecessorId: args.parentCategoryId },
        ctx.res,
      );
      if (!result.success) refused(result.message);
      return jsonResult(
        'Category moved. Its pages refresh within a minute.',
        await categoryAfterWrite(ctx, category.id),
      );
    },
  },
  {
    name: 'reorder_categories',
    scope: 'catalog.categories.move',
    title: 'Reorder categories',
    description:
      'Set the display order of the categories under one parent (or of the top-level categories, with parentCategoryId null). Pass every one of them exactly once, in the new order: get_category on the parent lists them.',
    inputSchema: {
      type: 'object',
      properties: {
        parentCategoryId: parentJson,
        categoryIds: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          description: 'All the category ids under that parent, in order.',
        },
      },
      required: ['parentCategoryId', 'categoryIds'],
      additionalProperties: false,
    },
    annotations: overwrites,
    meta: invocation('Reordering categories…', 'Categories reordered'),
    parse: (args) => reorderArgs.parse(args),
    run: async (ctx, args: z.infer<typeof reorderArgs>) => {
      const result = await reorderCategories(
        actorOf(ctx),
        args.parentCategoryId,
        args.categoryIds,
        ctx.res,
      );
      if (!result.success) refused(result.message);
      const order = await afterWrite(() => children(args.parentCategoryId));
      return jsonResult(
        result.changed === false
          ? 'Nothing to change: the categories were already in this order.'
          : 'Categories reordered. The page showing them refreshes within a minute.',
        { parentCategoryId: args.parentCategoryId, categories: order },
      );
    },
  },
  {
    name: 'set_category_popular',
    scope: 'catalog.categories.popular',
    title: 'Mark category popular',
    description: `Mark a category popular or not. Popular top-level categories come first in the home page's category grid; at most ${POPULAR_CATEGORIES_SECTION_MAX} top-level categories can be popular at once.`,
    inputSchema: {
      type: 'object',
      properties: {
        categoryId: idJson('The category id from list_categories.'),
        popular: { type: 'boolean' },
      },
      required: ['categoryId', 'popular'],
      additionalProperties: false,
    },
    annotations: overwrites,
    meta: invocation('Saving the category…', 'Category saved'),
    parse: (args) => popularArgs.parse(args),
    run: async (ctx, args: z.infer<typeof popularArgs>) => {
      const category = await activeCategoryRow(args.categoryId);
      if (category.popular === args.popular) {
        return unchanged(
          `the category is already ${args.popular ? '' : 'not '}popular.`,
          await categoryView(ctx, category),
        );
      }
      const result = await editCategory(
        actorOf(ctx),
        category.id,
        { popular: args.popular },
        ctx.res,
      );
      if (!result.success) refused(result.message);
      return jsonResult(
        args.popular
          ? 'Category marked popular.'
          : 'Category no longer popular.',
        await categoryAfterWrite(ctx, category.id),
      );
    },
  },
  {
    name: 'set_category_image',
    scope: 'catalog.categories.images',
    needsFiles: true,
    title: 'Set category image',
    description:
      "Give a category an image from this conversation (attached by the user or generated by you), replacing its current one, whose file is deleted from the server. It shows on the category's card, at most 720px wide. JPEG, PNG or WebP, up to 10 MB.",
    inputSchema: {
      type: 'object',
      properties: {
        categoryId: idJson('The category id from list_categories.'),
        image: fileParamJson,
      },
      required: ['categoryId', 'image'],
      additionalProperties: false,
    },
    annotations: overwrites,
    meta: {
      'openai/fileParams': ['image'],
      ...invocation('Uploading the image to xmobile…', 'Category image set'),
    },
    parse: (args) => setImageArgs.parse(args),
    run: async (ctx, args: z.infer<typeof setImageArgs>) => {
      // Checked before the download so a wrong id costs no transfer.
      await activeCategoryRow(args.categoryId);
      const { old } = await storeAndSetImage(ctx, args.categoryId, args.image);
      const note =
        old != null
          ? ` ${REMOVED_IMAGE_NOTE[await deleteUnusedCategoryImage(old)]}`
          : '';
      return jsonResult(
        `Category image set. Its pages refresh within a minute.${note}`,
        await categoryAfterWrite(ctx, args.categoryId),
      );
    },
  },
  {
    name: 'remove_category_image',
    scope: 'catalog.categories.images',
    title: 'Remove category image',
    description:
      "Take a category's image off and delete its file from the server, unless another category uses it too. This can't be undone; the category then shows without an image.",
    inputSchema: {
      type: 'object',
      properties: {
        categoryId: idJson('The category id from list_categories.'),
      },
      required: ['categoryId'],
      additionalProperties: false,
    },
    annotations: overwrites,
    meta: invocation('Removing the image…', 'Category image removed'),
    parse: (args) => categoryIdArgs.parse(args),
    run: async (ctx, { categoryId }: z.infer<typeof categoryIdArgs>) => {
      const category = await activeCategoryRow(categoryId);
      if (category.imgUrl == null) {
        return unchanged(
          'the category has no image.',
          await categoryView(ctx, category),
        );
      }
      let old: string | null = null;
      const result = await editCategory(
        actorOf(ctx),
        categoryId,
        {
          image: async (existing) => {
            old = existing.imgUrl;
            return null;
          },
        },
        ctx.res,
      );
      if (!result.success) refused(result.message);
      const note =
        old != null
          ? ` ${REMOVED_IMAGE_NOTE[await deleteUnusedCategoryImage(old)]}`
          : '';
      return jsonResult(
        `Category image removed.${note}`,
        await categoryAfterWrite(ctx, categoryId),
      );
    },
  },
  {
    name: 'delete_category',
    scope: 'catalog.categories.delete',
    title: 'Delete category',
    description:
      "Delete a category with everything under it: its subcategories and all their products, which leave the shop and every customer's cart. The xmobile admin has no undo for this. Two steps: called without confirmCode it deletes nothing and returns what would go, with a confirmCode. Show the user that preview, and only once they confirm in this chat, call again with the confirmCode.",
    inputSchema: {
      type: 'object',
      properties: {
        categoryId: idJson('The category id from list_categories.'),
        confirmCode: {
          type: 'string',
          description:
            'From the preview, once the user has confirmed it. Omit to get the preview.',
        },
      },
      required: ['categoryId'],
      additionalProperties: false,
    },
    annotations: destroys,
    meta: invocation('Deleting the category…', 'Done'),
    parse: (args) => deleteArgs.parse(args),
    run: async (ctx, args: z.infer<typeof deleteArgs>): Promise<ToolResult> => {
      const plan = await categoryDeletePlan(args.categoryId);
      if (plan == null) refused(CATEGORY_NOT_FOUND);
      if (args.confirmCode == null || plan.blockedByBanner) {
        const preview = await deletePreview(plan);
        if (plan.blockedByBanner) {
          return {
            ...jsonResult(
              'This category cannot be deleted: an active promo banner on the home page leads into it or one of its products. Nothing was deleted. Ask the user to turn that banner off in the xmobile admin first.',
              preview,
            ),
            isError: true,
          };
        }
        return jsonResult(
          `Nothing was deleted yet. Deleting ${preview.path} would also delete ${preview.subcategoryCount} subcategor${preview.subcategoryCount === 1 ? 'y' : 'ies'} and ${preview.productCount} product(s), and take those products out of customers' carts. Show the user this and ask them to confirm; if they do, call delete_category again with this confirmCode.`,
          { ...preview, confirmCode: confirmCodeOf(plan) },
        );
      }
      const result = await deleteCategoryTree(
        actorOf(ctx),
        args.categoryId,
        ctx.res,
        (current) =>
          confirmCodeOf(current) === args.confirmCode
            ? null
            : { success: false, status: 409, message: STALE_CONFIRM_CODE },
      );
      if (
        !result.success &&
        result.message === STALE_CONFIRM_CODE &&
        result.plan != null
      ) {
        const preview = await deletePreview(result.plan);
        return {
          ...jsonResult(
            'Nothing was deleted: what this category holds changed since the preview, or the confirmCode is wrong. Here is the current preview; show it to the user and ask again.',
            { ...preview, confirmCode: confirmCodeOf(result.plan) },
          ),
          isError: true,
        };
      }
      if (!result.success || result.plan == null) refused(result.message);
      const done = result.plan;
      return jsonResult(
        `Deleted ${done.subtreeIds.length} categor${done.subtreeIds.length === 1 ? 'y' : 'ies'} and ${done.products.length} product(s). Their pages refresh within a minute.`,
        {
          categoryId: args.categoryId,
          deleted: true,
          categories: done.subtreeIds.length,
          products: done.products.length,
        },
      );
    },
  },
];
