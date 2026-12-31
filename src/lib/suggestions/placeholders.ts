/**
 * Ids of things that do not exist yet. A Helper's new category, brand, product
 * or price gets a placeholder; the suggestion creating it has it as `itemId`
 * and `CREATE_FIELD` as field. Any other change naming a placeholder, in its
 * `itemId` or anywhere in its wanted value, depends on that suggestion, and the
 * engine puts the real id in once it is approved.
 */
import { randomUUID } from 'node:crypto';

import dbClient from '@/lib/dbClient';
import type { Suggestion } from '@prisma/client';

export const CREATE_FIELD = 'create';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const EVERY = new RegExp(`new-${UUID}`, 'g');
const EXACT = new RegExp(`^new-${UUID}$`);

export const newPlaceholderId = (): string => `new-${randomUUID()}`;

/** Whether the value is a placeholder id and nothing else. */
export const isPlaceholder = (value: unknown): value is string =>
  typeof value === 'string' && EXACT.test(value);

/** Every placeholder inside any string of the value, object keys included. */
export function findPlaceholders(value: unknown): string[] {
  const found = JSON.stringify(value ?? null).match(EVERY) ?? [];
  return [...new Set(found)];
}

/** A copy of a JSON value with the known placeholders replaced everywhere. */
export function replacePlaceholders<T>(
  value: T,
  ids: ReadonlyMap<string, string>,
): T {
  if (value === undefined || ids.size === 0) return value;
  return JSON.parse(
    // Ids hold nothing JSON would escape, so the text can be replaced as is.
    JSON.stringify(value).replace(EVERY, (found) => ids.get(found) ?? found),
  );
}

/**
 * The waiting suggestion that will create the thing, for a handler's
 * `validate`: the thing itself cannot be read yet. Null when there is none, or
 * it is not `authorId`'s. One made earlier in the same Save is not stored yet:
 * look for it in `alongside`.
 */
export function waitingCreation(
  placeholderId: string,
  authorId?: string,
): Promise<Suggestion | null> {
  return dbClient.suggestion.findFirst({
    where: {
      itemId: placeholderId,
      field: CREATE_FIELD,
      status: 'WAITING',
      authorId,
    },
  });
}
