import {
  changedFields,
  FieldChange,
  logAdminActivity,
} from '@/lib/adminActivity';
import dbClient from '@/lib/dbClient';
import type { Category, Prisma } from '@prisma/client';

type CategorySnapshot = Pick<
  Category,
  'id' | 'name' | 'popular' | 'predecessorId' | 'imgUrl'
>;

/**
 * Category names are stored as a JSON blob keyed by locale. The activity log
 * keeps one readable label, preferring English, so a row stays meaningful after
 * the category is renamed or deleted.
 */
export function categoryLabel(rawName: string | null | undefined): string {
  if (!rawName) return '';
  try {
    const parsed = JSON.parse(rawName) as unknown;
    if (parsed !== null && typeof parsed === 'object') {
      const names = parsed as Record<string, unknown>;
      if (typeof names.en === 'string' && names.en.trim() !== '') {
        return names.en;
      }
      const first = Object.values(names).find(
        (value) => typeof value === 'string' && value.trim() !== '',
      );
      return typeof first === 'string' ? first : '';
    }
  } catch {
    // Not JSON: legacy plain-string name.
  }
  return rawName;
}

/** Never throws: a failed lookup must not break the save being logged. */
export async function categoryNameById(
  id: string | null | undefined,
): Promise<string | null> {
  if (!id) return null;
  try {
    const category = await dbClient.category.findUnique({
      where: { id },
      select: { name: true },
    });
    return category ? categoryLabel(category.name) : null;
  } catch {
    return null;
  }
}

export function buildCategoryUpdateMeta(
  before: CategorySnapshot,
  after: CategorySnapshot,
  parentNames: { from: string | null; to: string | null },
  /** For a name edit the English-first label doesn't show. */
  nameChange?: FieldChange,
): Prisma.InputJsonObject | null {
  const changes: Record<string, FieldChange> = changedFields(
    { name: categoryLabel(before.name), popular: before.popular },
    { name: categoryLabel(after.name), popular: after.popular },
    ['name', 'popular'],
  );
  if (nameChange != null && changes.name == null) changes.name = nameChange;
  if (before.predecessorId !== after.predecessorId) {
    changes.parent = { from: parentNames.from, to: parentNames.to };
  }
  const imageChanged = before.imgUrl !== after.imgUrl;
  if (Object.keys(changes).length === 0 && !imageChanged) return null;

  return {
    name: categoryLabel(after.name),
    changes,
    ...(imageChanged ? { imageChanged: true } : {}),
  };
}

export async function recordCategoryCreated(
  userId: string | undefined,
  category: Pick<Category, 'id' | 'name' | 'predecessorId'>,
  /** Added to the entry, e.g. `{ via: 'mcp' }`. */
  extraMeta?: Prisma.InputJsonObject,
): Promise<void> {
  const parent = await categoryNameById(category.predecessorId);
  logAdminActivity({
    userId,
    entity: 'CATEGORY',
    action: 'CREATE',
    entityId: category.id,
    meta: {
      name: categoryLabel(category.name),
      ...(parent != null ? { parent } : {}),
      ...extraMeta,
    },
  });
}

export async function recordCategoryUpdated(
  userId: string | undefined,
  before: CategorySnapshot,
  after: CategorySnapshot,
  /** Added to the entry, e.g. `{ via: 'mcp' }`. */
  extraMeta?: Prisma.InputJsonObject,
  nameChange?: FieldChange,
): Promise<void> {
  const moved = before.predecessorId !== after.predecessorId;
  const [from, to] = moved
    ? await Promise.all([
        categoryNameById(before.predecessorId),
        categoryNameById(after.predecessorId),
      ])
    : [null, null];
  const meta = buildCategoryUpdateMeta(before, after, { from, to }, nameChange);
  if (meta == null) return;
  logAdminActivity({
    userId,
    entity: 'CATEGORY',
    action: 'UPDATE',
    entityId: after.id,
    meta: { ...meta, ...extraMeta },
  });
}

export function recordCategoryDeleted(
  userId: string | undefined,
  category: { id: string; name: string | null },
  counts: { subcategories: number; products: number },
  /** Added to the entry, e.g. `{ via: 'mcp' }`. */
  extraMeta?: Prisma.InputJsonObject,
): void {
  logAdminActivity({
    userId,
    entity: 'CATEGORY',
    action: 'DELETE',
    entityId: category.id,
    meta: { name: categoryLabel(category.name), ...counts, ...extraMeta },
  });
}

export function recordCategoryReordered(
  userId: string | undefined,
  category: { id: string; name: string | null },
  direction: 'up' | 'down',
): void {
  logAdminActivity({
    userId,
    entity: 'CATEGORY',
    action: 'UPDATE',
    entityId: category.id,
    meta: { name: categoryLabel(category.name), kind: 'REORDER', direction },
  });
}

/**
 * A whole sibling list put in a new order at once (the AI's reorder), where
 * the admin moves one category a step. Logged against the parent; `name` is
 * the parent's, absent for the top level.
 */
export async function recordCategoriesReordered(
  userId: string | undefined,
  parentId: string | null,
  extraMeta?: Prisma.InputJsonObject,
): Promise<void> {
  const parent = await categoryNameById(parentId);
  logAdminActivity({
    userId,
    entity: 'CATEGORY',
    action: 'UPDATE',
    entityId: parentId,
    meta: {
      kind: 'REORDER_CHILDREN',
      ...(parent != null ? { name: parent } : {}),
      ...extraMeta,
    },
  });
}
