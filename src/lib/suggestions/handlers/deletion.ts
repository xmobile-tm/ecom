/**
 * Deleting a product or a whole category, and bringing a deleted product back.
 * A delete's live value is what it would take away, so changed contents make it
 * outdated.
 */
import { categoryLabel } from '@/lib/categoryActivity';
import {
  CATEGORY_HAS_ACTIVE_BANNER,
  CATEGORY_NOT_FOUND,
  CategoryDeletePlan,
  categoryDeletePlan,
  deleteCategoryTree,
} from '@/lib/categoryWrites';
import dbClient from '@/lib/dbClient';
import { referencedPriceIds } from '@/lib/outOfStock';
import {
  deleteProduct,
  PRODUCT_HAS_ACTIVE_BANNER,
  PRODUCT_NOT_FOUND,
  restoreProduct,
} from '@/lib/productWrites';
import type { Suggestion } from '@prisma/client';

import type {
  Json,
  SuggestionDescription,
  SuggestionHandler,
  SuggestionTarget,
} from '../types';
import {
  APPROVAL,
  CATEGORY_DELETE,
  categoryScopeKeys,
  fieldLock,
  PRODUCT_DELETE,
  PRODUCT_RESTORE,
  ProductRestoreValue,
  productScopeKeys,
} from './common';

/** How many names a card lists before "+N". */
const NAMES_SHOWN = 5;

type ProductContents = {
  name: string;
  categoryId: string;
  brandId: string | null;
  priceIds: string[];
  images: string[];
};

type CategoryContents = {
  name: string;
  /** The category itself and every active one under it. */
  categories: string[];
  products: string[];
};

/** The prices the products own or name. */
async function priceIdsOf(productIds: string[]): Promise<string[]> {
  const [products, owned] = await Promise.all([
    dbClient.product.findMany({
      where: { id: { in: productIds } },
      select: { price: true, tags: true },
    }),
    dbClient.prices.findMany({
      where: { productId: { in: productIds } },
      select: { id: true },
    }),
  ]);
  return [
    ...new Set([
      ...owned.map((price) => price.id),
      ...products.flatMap((p) => referencedPriceIds(p.price, p.tags)),
    ]),
  ].sort();
}

const isDelete = (
  target: SuggestionTarget,
  newValue: Json,
  itemType: string,
): boolean =>
  target.itemType === itemType &&
  target.field === 'delete' &&
  newValue === true;

async function productContents(id: string): Promise<ProductContents | null> {
  const product = await dbClient.product.findFirst({
    where: { id, deletedAt: null },
    select: { name: true, categoryId: true, brandId: true, imgUrls: true },
  });
  if (!product) return null;
  const { imgUrls: images, ...rest } = product;
  return { ...rest, images, priceIds: await priceIdsOf([id]) };
}

const contentsOfPlan = (plan: CategoryDeletePlan): CategoryContents => ({
  name: plan.category.name,
  categories: [...plan.subtreeIds].sort(),
  products: plan.products.map((product) => product.id).sort(),
});

/** Full paths ("Parent > Child"), deleted categories included. */
async function categoryPathNamer(): Promise<(id: string) => string> {
  // One small table; a card may name categories that are gone by now.
  const rows = await dbClient.category.findMany({
    select: { id: true, name: true, predecessorId: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const path = (id: string, depth = 0): string => {
    const row = byId.get(id);
    if (!row) return APPROVAL.gone;
    const own = categoryLabel(row.name);
    return row.predecessorId != null && depth < 20
      ? `${path(row.predecessorId, depth + 1)} > ${own}`
      : own;
  };
  return (id) => path(id);
}

const brandName = async (id: string | null): Promise<string> => {
  if (id == null) return APPROVAL.none;
  const brand = await dbClient.brand.findUnique({
    where: { id },
    select: { name: true },
  });
  return brand?.name ?? APPROVAL.gone;
};

/** "12: A, B, C, D, E +7" */
async function counted(
  ids: string[],
  names: (shown: string[]) => Promise<string[]>,
): Promise<string> {
  if (ids.length === 0) return APPROVAL.none;
  const shown = await names(ids.slice(0, NAMES_SHOWN));
  const rest = ids.length - shown.length;
  return `${ids.length}: ${shown.join(', ')}${rest > 0 ? ` +${rest}` : ''}`;
}

const gone = (label: string, from: string) => ({
  label,
  from,
  to: null as string | null,
});

/**
 * The customers' cart lines that go too. Not part of the contents: customers
 * change them all the time. Unknown once decided.
 */
async function cartLines(
  suggestion: Suggestion,
  productIds: string[],
): Promise<SuggestionDescription['lines']> {
  if (suggestion.status !== 'WAITING') return [];
  const count = await dbClient.cartItem.count({
    where: { productId: { in: productIds } },
  });
  return [gone(APPROVAL.cartLines, count > 0 ? String(count) : APPROVAL.none)];
}

const productDelete: SuggestionHandler = {
  action: PRODUCT_DELETE,

  // A product already gone reads as what was asked for: "Already done".
  async readLive(target) {
    return (await productContents(target.itemId)) ?? true;
  },

  async keys(target) {
    const priceIds = await priceIdsOf([target.itemId]);
    return {
      lockKeys: [fieldLock(target)],
      scopeKeys: await productScopeKeys([target.itemId]),
      deletesKeys: [
        `product:${target.itemId}`,
        ...priceIds.map((id) => `price:${id}`),
      ],
    };
  },

  async validate(target, newValue) {
    if (!isDelete(target, newValue, 'product')) return 'Unknown field';
    if (!(await productContents(target.itemId))) return PRODUCT_NOT_FOUND;
    const banner = await dbClient.promoBanner.findFirst({
      where: {
        deletedAt: null,
        isActive: true,
        redirectProductId: target.itemId,
      },
      select: { id: true },
    });
    return banner ? PRODUCT_HAS_ACTIVE_BANNER : null;
  },

  async apply(target, _newValue, context) {
    const result = await deleteProduct(
      { userId: context.actor.id, activityMeta: context.activityMeta },
      target.itemId,
      context.revalidator,
    );
    return result.success
      ? { ok: true }
      : { ok: false, reason: result.message ?? 'Failed to delete' };
  },

  async describe(row) {
    const contents = row.oldValue as ProductContents;
    const path = await categoryPathNamer();
    return {
      itemName: categoryLabel(contents.name),
      pictureUrl: contents.images[0] ?? null,
      lines: [
        gone(APPROVAL.name, categoryLabel(contents.name)),
        gone(APPROVAL.category, path(contents.categoryId)),
        gone(APPROVAL.brand, await brandName(contents.brandId)),
        ...(await cartLines(row, [row.itemId])),
      ],
      warnings: [APPROVAL.deletesProduct],
    };
  },
};

const categoryDelete: SuggestionHandler = {
  action: CATEGORY_DELETE,

  async readLive(target) {
    const plan = await categoryDeletePlan(target.itemId);
    return plan ? contentsOfPlan(plan) : true;
  },

  async keys(target) {
    const { categories, products } = contentsOfPlan(
      (await categoryDeletePlan(target.itemId))!,
    );
    const priceIds = await priceIdsOf(products);
    return {
      lockKeys: [fieldLock(target)],
      scopeKeys: await categoryScopeKeys([target.itemId]),
      deletesKeys: [
        ...categories.map((id) => `category:${id}`),
        ...products.map((id) => `product:${id}`),
        ...priceIds.map((id) => `price:${id}`),
      ],
    };
  },

  async validate(target, newValue) {
    if (!isDelete(target, newValue, 'category')) return 'Unknown field';
    const plan = await categoryDeletePlan(target.itemId);
    if (!plan) return CATEGORY_NOT_FOUND;
    return plan.blockedByBanner ? CATEGORY_HAS_ACTIVE_BANNER : null;
  },

  async apply(target, _newValue, context) {
    const { oldValue } = await dbClient.suggestion.findUniqueOrThrow({
      where: { id: context.suggestionId },
      select: { oldValue: true },
    });
    const approved = oldValue as CategoryContents;
    const result = await deleteCategoryTree(
      { userId: context.actor.id, activityMeta: context.activityMeta },
      target.itemId,
      context.revalidator,
      // Changed since it was checked: nothing is deleted.
      (plan) => {
        const { categories, products } = contentsOfPlan(plan);
        return String([categories, products]) ===
          String([approved.categories, approved.products])
          ? null
          : { success: false, message: 'approvalCheckFailed', status: 409 };
      },
    );
    return result.success
      ? { ok: true }
      : { ok: false, reason: result.message ?? 'Failed to delete' };
  },

  async describe(row) {
    const contents = row.oldValue as CategoryContents;
    const path = await categoryPathNamer();
    const category = await dbClient.category.findUnique({
      where: { id: row.itemId },
      select: { imgUrl: true },
    });
    const subcategories = contents.categories.filter((id) => id !== row.itemId);
    const names = async (ids: string[]) => {
      const found = await dbClient.product.findMany({
        where: { id: { in: ids } },
        select: { name: true },
        orderBy: { id: 'asc' },
      });
      return found.map((product) => categoryLabel(product.name));
    };
    return {
      itemName: categoryLabel(contents.name),
      pictureUrl: category?.imgUrl ?? null,
      lines: [
        gone(APPROVAL.name, path(row.itemId)),
        gone(
          APPROVAL.subcategories,
          await counted(subcategories, async (shown) =>
            shown.map((id) => path(id)),
          ),
        ),
        gone(APPROVAL.products, await counted(contents.products, names)),
        ...(await cartLines(row, contents.products)),
      ],
      warnings: [APPROVAL.deletesCategory],
    };
  },
};

const findProduct = (id: string) =>
  dbClient.product.findUnique({
    where: { id },
    select: {
      name: true,
      imgUrls: true,
      deletedAt: true,
      categoryId: true,
      brandId: true,
    },
  });

const hasRestoreShape = (value: unknown): value is ProductRestoreValue => {
  const { categoryId, brandId, ...rest } = (value ?? {}) as Record<
    string,
    unknown
  >;
  return (
    typeof categoryId === 'string' &&
    typeof brandId === 'string' &&
    Object.keys(rest).length === 0
  );
};

const productRestore: SuggestionHandler = {
  action: PRODUCT_RESTORE,

  // A product already back reads as what was asked for.
  async readLive(target, newValue) {
    const product = await findProduct(target.itemId);
    if (!product) return undefined;
    const { deletedAt, categoryId, brandId } = product;
    return deletedAt
      ? { deletedAt: deletedAt.toISOString(), categoryId, brandId }
      : newValue;
  },

  async keys(target, newValue) {
    const { categoryId, brandId } = newValue as ProductRestoreValue;
    return {
      lockKeys: [fieldLock(target)],
      scopeKeys: [
        `product:${target.itemId}`,
        `brand:${brandId}`,
        ...(await categoryScopeKeys([categoryId])),
      ],
    };
  },

  // The same refusals as `restoreProduct`.
  async validate(target, newValue) {
    if (target.itemType !== 'product' || target.field !== 'restore') {
      return 'Unknown field';
    }
    if (!hasRestoreShape(newValue)) return 'emptyField';
    const [category, brand] = await Promise.all([
      dbClient.category.findFirst({
        where: { id: newValue.categoryId, deletedAt: null },
        select: { id: true },
      }),
      dbClient.brand.findUnique({
        where: { id: newValue.brandId },
        select: { id: true },
      }),
    ]);
    if (!category) return CATEGORY_NOT_FOUND;
    return brand ? null : 'brandNotFound';
  },

  async apply(target, newValue, context) {
    const result = await restoreProduct(
      { userId: context.actor.id, activityMeta: context.activityMeta },
      target.itemId,
      newValue as ProductRestoreValue,
      context.revalidator,
    );
    return result.success
      ? { ok: true, resultId: target.itemId }
      : { ok: false, reason: result.message ?? 'Failed to restore' };
  },

  async describe(row) {
    const before = row.oldValue as {
      categoryId: string;
      brandId: string | null;
    };
    const after = row.newValue as ProductRestoreValue;
    const product = await findProduct(row.itemId);
    const path = await categoryPathNamer();
    return {
      itemName: product ? categoryLabel(product.name) : APPROVAL.gone,
      pictureUrl: product?.imgUrls[0] ?? null,
      lines: [
        { label: APPROVAL.state, from: APPROVAL.gone, to: APPROVAL.restored },
        {
          label: APPROVAL.category,
          from: path(before.categoryId),
          to: path(after.categoryId),
        },
        {
          label: APPROVAL.brand,
          from: await brandName(before.brandId),
          to: await brandName(after.brandId),
        },
      ],
    };
  },
};

export const deletionHandlers: SuggestionHandler[] = [
  productDelete,
  categoryDelete,
  productRestore,
];
