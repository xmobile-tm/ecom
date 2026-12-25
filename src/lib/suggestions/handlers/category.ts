import { categoryLabel } from '@/lib/categoryActivity';
import {
  categorySiblingOrderBy,
  stepSiblingOrder,
} from '@/lib/categoryHierarchy';
import {
  CATEGORY_NOT_FOUND,
  CATEGORY_ORDER_STALE,
  categoryParentRefusal,
  CategoryEdit,
  editCategory,
  popularRootLimitReached,
  reorderCategories,
} from '@/lib/categoryWrites';
import dbClient from '@/lib/dbClient';
import {
  categoryPaths,
  Locale,
  LOCALES,
  mergeLocaleText,
  parseLocaleText,
  storedLocaleText,
} from '@/lib/mcp/catalogKit';
import { POPULAR_ROOT_LIMIT_CODE } from '@/pages/lib/popularCategoriesLayout';
import { Category, Prisma, Suggestion } from '@prisma/client';

import type {
  ApplyContext,
  ApplyResult,
  Json,
  ProposedChange,
  SuggestionDescription,
  SuggestionHandler,
  SuggestionTarget,
  ValidateStage,
} from '../types';
import {
  APPROVAL,
  CATEGORY_MOVE,
  CATEGORY_POPULAR,
  CATEGORY_RENAME,
  CATEGORY_REORDER,
  CATEGORY_ROOT,
  categoryScopeKeys,
  fieldLock,
  isStringList,
  sameText,
  textOrNull,
} from './common';

const NOT_TOP_LEVEL = 'Popular applies only to top-level categories';

const activeCategory = (id: string) =>
  dbClient.category.findFirst({ where: { id, deletedAt: null } });

/** Also finds deleted ones, so old cards keep their names. */
const anyCategory = (id: string) =>
  dbClient.category.findUnique({ where: { id } });

const parentIdOf = (itemId: string): string | null =>
  itemId === CATEGORY_ROOT ? null : itemId;

const childIds = async (parentId: string | null): Promise<string[]> =>
  (
    await dbClient.category.findMany({
      where: { predecessorId: parentId, deletedAt: null },
      orderBy: categorySiblingOrderBy,
      select: { id: true },
    })
  ).map((row) => row.id);

/** "name.ru" gives "ru"; null for any other field. */
function nameLocale(field: string): Locale | null {
  const [key, locale] = field.split('.');
  return key === 'name' && LOCALES.includes(locale as Locale)
    ? (locale as Locale)
    : null;
}

async function edit(
  target: SuggestionTarget,
  change: CategoryEdit,
  context: ApplyContext,
  nameChange?: { from: string | null; to: string | null },
): Promise<ApplyResult> {
  const result = await editCategory(
    {
      userId: context.actor.id,
      activityMeta: context.activityMeta,
      approval: { nameChange },
    },
    target.itemId,
    change,
    context.revalidator,
  );
  return result.success
    ? { ok: true, resultId: target.itemId }
    : { ok: false, reason: result.message ?? 'Failed to save' };
}

async function card(
  row: Suggestion,
  line: SuggestionDescription['lines'][number],
  warnings: (category: Category) => string[] = () => [],
): Promise<SuggestionDescription> {
  const category = await anyCategory(row.itemId);
  return {
    itemName: category ? categoryLabel(category.name) : APPROVAL.gone,
    pictureUrl: category?.imgUrl ?? null,
    lines: [line],
    warnings: category ? warnings(category) : [],
  };
}

const rename: SuggestionHandler = {
  action: CATEGORY_RENAME,

  async readLive(target) {
    const category = await activeCategory(target.itemId);
    if (!category) return undefined;
    const locale = nameLocale(target.field);
    return locale ? parseLocaleText(category.name)[locale] ?? null : null;
  },

  async keys(target) {
    return {
      lockKeys: [fieldLock(target)],
      scopeKeys: await categoryScopeKeys([target.itemId]),
    };
  },

  async validate(target, newValue) {
    const locale = nameLocale(target.field);
    if (target.itemType !== 'category' || !locale) return 'Unknown field';
    if (newValue !== null && typeof newValue !== 'string') return 'emptyField';
    if (locale === 'en' && textOrNull(newValue) == null) {
      return 'englishNameRequired';
    }
    return (await activeCategory(target.itemId)) ? null : CATEGORY_NOT_FOUND;
  },

  equals: sameText,

  async apply(target, newValue, context) {
    const category = await activeCategory(target.itemId);
    if (!category) return { ok: false, reason: CATEGORY_NOT_FOUND };
    const locale = nameLocale(target.field)!;
    const current = parseLocaleText(category.name);
    const name = mergeLocaleText(current, {
      [locale]: textOrNull(newValue) ?? '',
    });
    return edit(target, { name: storedLocaleText(name) }, context, {
      from: current[locale] ?? null,
      to: textOrNull(newValue),
    });
  },

  async describe(row) {
    const locale = nameLocale(row.field)!;
    return card(row, {
      label: APPROVAL.name,
      locale,
      from: textOrNull(row.oldValue) ?? APPROVAL.none,
      to: textOrNull(row.newValue) ?? APPROVAL.none,
    });
  },
};

const move: SuggestionHandler = {
  action: CATEGORY_MOVE,

  async readLive(target) {
    const category = await activeCategory(target.itemId);
    return category ? category.predecessorId : undefined;
  },

  async keys(target, newValue) {
    return {
      lockKeys: [fieldLock(target)],
      // Where it is, and where it is going.
      scopeKeys: await categoryScopeKeys([
        target.itemId,
        newValue as string | null,
      ]),
    };
  },

  async validate(target, newValue) {
    if (target.itemType !== 'category' || target.field !== 'parentId') {
      return 'Unknown field';
    }
    if (newValue !== null && textOrNull(newValue) == null) {
      return 'emptyField';
    }
    if (!(await activeCategory(target.itemId))) return CATEGORY_NOT_FOUND;
    if (newValue === null) return null;
    const refusal = await categoryParentRefusal(
      target.itemId,
      String(newValue),
    );
    return refusal?.message ?? null;
  },

  apply: (target, newValue, context) =>
    edit(target, { predecessorId: newValue as string | null }, context),

  async describe(row) {
    const ids = [row.oldValue, row.newValue] as (string | null)[];
    const path = await categoryPaths(ids);
    const [from, to] = ids.map((id) =>
      id == null ? APPROVAL.topLevel : path(id) ?? APPROVAL.gone,
    );
    return card(
      row,
      { label: APPROVAL.parentCategory, from, to },
      // Only while waiting: later the flag no longer shows what it was.
      (category) =>
        row.status === 'WAITING' && category.popular && row.newValue != null
          ? [APPROVAL.popularCleared]
          : [],
    );
  },
};

/**
 * A waiting move to the top level counts at suggest time, so one Save can move
 * a category up and mark it popular (the move is suggested first).
 */
const movingToTop = async (categoryId: string): Promise<boolean> =>
  (await dbClient.suggestion.count({
    where: {
      action: CATEGORY_MOVE,
      itemId: categoryId,
      status: 'WAITING',
      newValue: { equals: Prisma.JsonNull },
    },
  })) > 0;

async function popularError(
  target: SuggestionTarget,
  newValue: Json,
  stage: ValidateStage,
  alongside: ProposedChange[] = [],
): Promise<string | null> {
  if (target.itemType !== 'category' || target.field !== 'popular') {
    return 'Unknown field';
  }
  if (typeof newValue !== 'boolean') return 'emptyField';
  const category = await activeCategory(target.itemId);
  if (!category) return CATEGORY_NOT_FOUND;
  if (
    category.predecessorId != null &&
    !(
      stage === 'suggest' &&
      (alongside.some(
        (change) =>
          change.action === CATEGORY_MOVE &&
          change.itemId === category.id &&
          change.newValue === null,
      ) ||
        (await movingToTop(category.id)))
    )
  ) {
    return NOT_TOP_LEVEL;
  }
  return newValue &&
    !category.popular &&
    (await popularRootLimitReached(category.id))
    ? POPULAR_ROOT_LIMIT_CODE
    : null;
}

const popularWord = (value: Json) =>
  value ? APPROVAL.isPopular : APPROVAL.notPopular;

const popular: SuggestionHandler = {
  action: CATEGORY_POPULAR,

  async readLive(target) {
    return (await activeCategory(target.itemId))?.popular;
  },

  async keys(target) {
    return {
      lockKeys: [fieldLock(target)],
      scopeKeys: await categoryScopeKeys([target.itemId]),
    };
  },

  validate: popularError,

  apply: (target, newValue, context) =>
    edit(target, { popular: newValue === true }, context),

  describe: (row) =>
    card(row, {
      label: APPROVAL.popular,
      from: popularWord(row.oldValue),
      to: popularWord(row.newValue),
    }),
};

const reorder: SuggestionHandler = {
  action: CATEGORY_REORDER,

  async readLive(target) {
    const parentId = parentIdOf(target.itemId);
    if (parentId != null && !(await activeCategory(parentId))) return undefined;
    return childIds(parentId);
  },

  async keys(target) {
    return {
      lockKeys: [`category-order:${target.itemId}`],
      scopeKeys: await categoryScopeKeys([parentIdOf(target.itemId)]),
    };
  },

  async validate(target, newValue) {
    if (target.itemType !== 'category' || target.field !== 'order') {
      return 'Unknown field';
    }
    if (!isStringList(newValue)) return 'emptyField';
    const current = new Set(await childIds(parentIdOf(target.itemId)));
    // Every child exactly once, as `reorderCategories` requires.
    return newValue.length === current.size &&
      new Set(newValue).size === newValue.length &&
      newValue.every((id) => current.has(id))
      ? null
      : CATEGORY_ORDER_STALE;
  },

  async apply(target, newValue, context) {
    const result = await reorderCategories(
      { userId: context.actor.id, activityMeta: context.activityMeta },
      parentIdOf(target.itemId),
      newValue as string[],
      context.revalidator,
    );
    return result.success
      ? { ok: true }
      : { ok: false, reason: result.message ?? 'Failed to save' };
  },

  async describe(row) {
    const before = row.oldValue as string[];
    const after = row.newValue as string[];
    const parentId = parentIdOf(row.itemId);
    const rows = await dbClient.category.findMany({
      where: { id: { in: [...before, ...after] } },
      select: { id: true, name: true },
    });
    const names = new Map(rows.map((c) => [c.id, categoryLabel(c.name)]));
    const list = (ids: string[]) =>
      ids
        .map((id, i) => `${i + 1}. ${names.get(id) ?? APPROVAL.gone}`)
        .join('\n');
    const line = {
      label: APPROVAL.order,
      from: list(before),
      to: list(after),
    };
    if (parentId == null) {
      return { itemName: APPROVAL.topLevel, lines: [line] };
    }
    return card(row, line);
  },
};

/**
 * For the admin screen's one-step up/down: the whole order to suggest as
 * `category.reorder`. A step builds on the author's waiting order for that
 * parent (`waitingId`), unless the live order changed under it. When the steps
 * add up to the live order again, `suggestChange` answers NOTHING_TO_SUGGEST:
 * withdraw `waitingId` then.
 */
export async function categoryOrderStep(
  categoryId: string,
  direction: 'up' | 'down',
  authorId: string,
): Promise<
  | { ok: true; itemId: string; order: string[]; waitingId?: string }
  | { ok: false; status: number; message: string }
> {
  const category = await activeCategory(categoryId);
  if (!category) {
    return { ok: false, status: 404, message: CATEGORY_NOT_FOUND };
  }
  const itemId = category.predecessorId ?? CATEGORY_ROOT;
  const live = await childIds(category.predecessorId);
  const waiting = await dbClient.suggestion.findFirst({
    where: {
      action: CATEGORY_REORDER,
      itemId,
      authorId,
      status: 'WAITING',
      expiresAt: { gt: new Date() },
    },
  });
  const current =
    waiting != null &&
    JSON.stringify(waiting.oldValue) === JSON.stringify(live);
  const order = stepSiblingOrder(
    current ? (waiting.newValue as string[]) : live,
    categoryId,
    direction,
  );
  if (order == null) {
    return {
      ok: false,
      status: 400,
      message:
        direction === 'up'
          ? 'Already first among siblings'
          : 'Already last among siblings',
    };
  }
  return { ok: true, itemId, order, waitingId: waiting?.id };
}

export const categoryHandlers: SuggestionHandler[] = [
  rename,
  move,
  popular,
  reorder,
];
