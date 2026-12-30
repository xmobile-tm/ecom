import { categoryLabel } from '@/lib/categoryActivity';
import {
  categorySiblingOrderBy,
  stepSiblingOrder,
} from '@/lib/categoryHierarchy';
import {
  CATEGORY_NOT_FOUND,
  CATEGORY_ORDER_STALE,
  CATEGORY_PARENT_CYCLE,
  CATEGORY_SLUG_TAKEN,
  categoryParentRefusal,
  CategoryEdit,
  checkNewCategory,
  createCategory,
  editCategory,
  PARENT_CATEGORY_NOT_FOUND,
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
import { trimLocaleName } from '@/lib/trimName';
import { POPULAR_ROOT_LIMIT_CODE } from '@/pages/lib/popularCategoriesLayout';
import { slugify } from '@/pages/lib/utils';
import { Category, Prisma, Suggestion } from '@prisma/client';

import { isPlaceholder } from '../placeholders';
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
  CATEGORY_CREATE,
  CATEGORY_MOVE,
  CATEGORY_POPULAR,
  CATEGORY_RENAME,
  CATEGORY_REORDER,
  CATEGORY_ROOT,
  CategoryCreateValue,
  categoryScopeKeys,
  creationValues,
  fieldLock,
  isStringList,
  sameText,
  textOrNull,
  waitingThing,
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

/**
 * Full paths ("Parent > Child") of real and not yet made categories, for the
 * cards.
 */
export async function categoryNamer(
  ids: (string | null | undefined)[],
): Promise<(id: string) => string> {
  const waiting = new Map<string, CategoryCreateValue>();
  const real = new Set<string>();
  let level = ids.filter((id): id is string => id != null);
  while (level.length > 0) {
    const placeholders = level.filter(
      (id) => isPlaceholder(id) && !waiting.has(id),
    );
    level.filter((id) => !isPlaceholder(id)).forEach((id) => real.add(id));
    // eslint-disable-next-line no-await-in-loop
    const found = await creationValues(placeholders);
    level = [...found].flatMap(([id, value]) => {
      const wanted = value as CategoryCreateValue;
      waiting.set(id, wanted);
      return wanted.predecessorId ?? [];
    });
  }
  const path = await categoryPaths([...real]);
  const name = (id: string, depth = 0): string => {
    if (!isPlaceholder(id)) return path(id) ?? APPROVAL.gone;
    const wanted = waiting.get(id);
    if (!wanted) return APPROVAL.gone;
    const own = categoryLabel(wanted.name);
    return wanted.predecessorId != null && depth < 20
      ? `${name(wanted.predecessorId, depth + 1)} > ${own}`
      : own;
  };
  return (id) => name(id);
}

/**
 * Why `parentId`, real or waiting, can't be `categoryId`'s parent. Walks up the
 * waiting categories to the first real one, then the live tree.
 */
async function parentRefusal(
  categoryId: string,
  parentId: string,
  alongside: ProposedChange[] = [],
): Promise<string | null> {
  const seen = new Set<string>();
  let current: string | null = parentId;
  while (current != null && isPlaceholder(current)) {
    if (current === categoryId || seen.has(current)) {
      return CATEGORY_PARENT_CYCLE;
    }
    seen.add(current);
    // eslint-disable-next-line no-await-in-loop
    const wanted = (await waitingThing(
      current,
      'category',
      alongside,
    )) as CategoryCreateValue | null;
    if (!wanted) return PARENT_CATEGORY_NOT_FOUND;
    current = wanted.predecessorId;
  }
  if (current == null) return null;
  return (await categoryParentRefusal(categoryId, current))?.message ?? null;
}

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

  async validate(target, newValue, _stage, alongside) {
    if (target.itemType !== 'category' || target.field !== 'parentId') {
      return 'Unknown field';
    }
    if (newValue !== null && textOrNull(newValue) == null) {
      return 'emptyField';
    }
    if (!(await activeCategory(target.itemId))) return CATEGORY_NOT_FOUND;
    if (newValue === null) return null;
    return parentRefusal(target.itemId, String(newValue), alongside);
  },

  apply: (target, newValue, context) =>
    edit(target, { predecessorId: newValue as string | null }, context),

  async describe(row) {
    const ids = [row.oldValue, row.newValue] as (string | null)[];
    const path = await categoryNamer(ids);
    const [from, to] = ids.map((id) =>
      id == null ? APPROVAL.topLevel : path(id),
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

const categorySlugOf = (name: string): string =>
  slugify(parseLocaleText(trimLocaleName(name)).en ?? '');

/**
 * A JSON map of texts, as `createCategory` reads a name. A correction sends the
 * wanted value as the author wrote it, so anything else is refused here.
 */
function isNameMap(name: unknown): name is string {
  if (typeof name !== 'string') return false;
  try {
    const map: unknown = JSON.parse(name);
    return (
      map != null &&
      typeof map === 'object' &&
      !Array.isArray(map) &&
      Object.values(map).every((text) => typeof text === 'string')
    );
  } catch {
    return false;
  }
}

const create: SuggestionHandler = {
  action: CATEGORY_CREATE,

  // Never asked for a placeholder; nothing to compare with.
  async readLive() {
    return null;
  },

  async keys(target, newValue) {
    const value = newValue as CategoryCreateValue;
    const slugKey = `category-slug:${categorySlugOf(value.name)}`;
    return {
      lockKeys: [fieldLock(target), slugKey],
      nameKeys: [slugKey],
      scopeKeys: [
        `category:${target.itemId}`,
        ...(await categoryScopeKeys([value.predecessorId])),
      ],
    };
  },

  async validate(target, newValue, _stage, alongside) {
    const value = newValue as CategoryCreateValue | null;
    if (
      target.itemType !== 'category' ||
      !isNameMap(value?.name) ||
      typeof value?.popular !== 'boolean' ||
      (value.predecessorId !== null && textOrNull(value.predecessorId) == null)
    ) {
      return 'Unknown field';
    }
    const parentId = value.predecessorId;
    const parentWaiting = parentId != null && isPlaceholder(parentId);
    const checked = await checkNewCategory(value, { parentWaiting });
    if (checked.ok === false) return checked.refusal.message!;
    if (parentId == null) return null;
    if (parentWaiting) {
      return parentRefusal(target.itemId, parentId, alongside);
    }
    // A live category waiting to move under this new one can't also hold it.
    const movingIn = await dbClient.suggestion.findMany({
      where: {
        action: CATEGORY_MOVE,
        status: 'WAITING',
        newValue: { equals: target.itemId },
      },
      select: { itemId: true },
    });
    if (movingIn.length === 0) return null;
    const above = await categoryScopeKeys([parentId]);
    return movingIn.some((row) => above.includes(`category:${row.itemId}`))
      ? CATEGORY_PARENT_CYCLE
      : null;
  },

  async apply(_target, newValue, context) {
    // Only these: a corrected value may carry more, such as an `image`.
    const {
      name,
      predecessorId,
      popular: isTop,
    } = newValue as CategoryCreateValue;
    const result = await createCategory(
      { userId: context.actor.id, activityMeta: context.activityMeta },
      { name, predecessorId, popular: isTop },
      context.revalidator,
    );
    if (result.success) return { ok: true, resultId: result.data!.id };
    // Saved by somebody between the check and the write.
    return { ok: false, reason: result.message ?? CATEGORY_SLUG_TAKEN };
  },

  async describe(row) {
    const value = row.newValue as CategoryCreateValue;
    const names = parseLocaleText(value.name);
    const path = await categoryNamer([value.predecessorId]);
    return {
      itemName: categoryLabel(value.name),
      lines: [
        ...LOCALES.filter((locale) => names[locale]).map((locale) => ({
          label: APPROVAL.name,
          locale,
          from: null,
          to: names[locale]!,
        })),
        {
          label: APPROVAL.parentCategory,
          from: null,
          to:
            value.predecessorId == null
              ? APPROVAL.topLevel
              : path(value.predecessorId),
        },
        ...(value.predecessorId == null
          ? [
              {
                label: APPROVAL.popular,
                from: null,
                to: popularWord(value.popular),
              },
            ]
          : []),
      ],
    };
  },
};

export const categoryHandlers: SuggestionHandler[] = [
  create,
  rename,
  move,
  popular,
  reorder,
];
