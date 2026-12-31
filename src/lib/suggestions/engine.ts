/* eslint-disable no-restricted-syntax, no-await-in-loop -- rows are decided
   one at a time on purpose: order matters and the VM is small. */
import { randomUUID } from 'node:crypto';

import dbClient from '@/lib/dbClient';
import type { Revalidatable } from '@/lib/revalidate';
import { Prisma, Suggestion, SuggestionStatus } from '@prisma/client';

import { recordSuggestionsDeclined } from './declineActivity';
import './handlers';
import {
  DEAD_PARENT,
  UNFINISHED,
  expire,
  expireSuggestions,
  failStuckSuggestions,
  move,
  waitingDependents,
} from './lifecycle';
import {
  CREATE_FIELD,
  findPlaceholders,
  isPlaceholder,
  replacePlaceholders,
} from './placeholders';
import { getSuggestionHandler } from './registry';
import { sharedReads } from './sharedReads';
import type {
  Json,
  Person,
  ProposedChange,
  SharedReads,
  SuggestionHandler,
  SuggestionKeys,
  SuggestionTarget,
} from './types';
import {
  findWaitingRefs,
  waitingImageExists,
  waitingRefOwner,
} from './waitingImageFiles';

/**
 * The life of a Helper's suggestion. Rows start WAITING; every transition is a
 * conditional update on the current status, so two admins or a double tap can
 * only win once. Locks exist exactly while a row is WAITING or APPLYING.
 *
 * Direct admin changes never come through here: admins are not blocked, their
 * edits just make a waiting suggestion OUTDATED.
 */

export const SUGGESTION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const MAX_WAITING_PER_AUTHOR = 300;
export const MAX_BULK = 20;
const CHECK_FAILED = 'approvalCheckFailed';

export { expireSuggestions, failStuckSuggestions, waitingDependents };
export { STUCK_APPLY_MS } from './lifecycle';
export type SuggestionCode =
  | 'UNKNOWN_ACTION'
  | 'REFUSED'
  | 'ITEM_NOT_FOUND'
  | 'NOTHING_TO_SUGGEST'
  | 'HELD_BY_OTHER'
  | 'BEING_APPLIED'
  | 'TOO_MANY_WAITING'
  | 'DELETE_WAITING'
  | 'INSIDE_WAITING'
  | 'PARENT_NOT_WAITING'
  | 'PARENT_NOT_APPROVED'
  | 'PARENT_CLOSED'
  | 'NOT_FOUND'
  | 'NOT_WAITING'
  | 'EXPIRED'
  | 'OUTDATED'
  | 'ALREADY_DONE'
  | 'CONFIRM_REQUIRED'
  | 'APPLY_REFUSED'
  | 'FAILED'
  | 'HAS_WAITING_CHILDREN'
  | 'ERROR'
  | 'ONE_BY_ONE'
  | 'TOO_MANY_AT_ONCE';

export type SuggestionOutcome =
  | {
      ok: true;
      suggestion: Suggestion;
      unchanged?: boolean;
      /** The author's waiting suggestions this one took the place of. */
      replaced?: string[];
    }
  | {
      ok: false;
      code: SuggestionCode;
      /** The handler's refusal or failure reason, where there is one. */
      reason?: string;
      /** Who holds the field, for HELD_BY_OTHER. */
      heldBy?: string;
      /** How many go with it, for HAS_WAITING_CHILDREN. */
      waitingChildren?: number;
      /** Which ones, parents before their children. */
      dependents?: Suggestion[];
      suggestion?: Suggestion;
    };

type Refused = Extract<SuggestionOutcome, { ok: false }>;

const no = (
  code: SuggestionCode,
  extra: Omit<Refused, 'ok' | 'code'> = {},
): Refused => ({ ok: false, code, ...extra });

/** Thrown inside a transaction to roll it back with an answer. */
class Refusal extends Error {
  constructor(readonly outcome: Refused) {
    super('suggestion refused');
  }
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const toJson = (value: Json) =>
  value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue);

/** As stored: drops `undefined`, turns dates into strings. */
const plain = (value: unknown): Json =>
  JSON.parse(JSON.stringify(value ?? null));

/** jsonb does not keep object key order, so compare with keys sorted. */
const canonical = (value: Json): string =>
  JSON.stringify(value, (_key, part) =>
    part !== null && typeof part === 'object' && !Array.isArray(part)
      ? Object.fromEntries(
          Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : part,
  );

const equalBy = (handler: SuggestionHandler, a: Json, b: Json): boolean =>
  handler.equals ? handler.equals(a, b) : canonical(a) === canonical(b);

const targetOf = (row: Suggestion): SuggestionTarget => ({
  itemType: row.itemType,
  itemId: row.itemId,
  field: row.field,
});

const find = (id: string) => dbClient.suggestion.findUnique({ where: { id } });

const createsThing = (change: SuggestionTarget): boolean =>
  change.field === CREATE_FIELD && isPlaceholder(change.itemId);

/** The not yet made things a change needs, apart from the one it creates. */
const neededBy = (
  change: SuggestionTarget & { newValue: unknown },
): string[] => {
  const own = createsThing(change);
  return findPlaceholders([own ? null : change.itemId, change.newValue]).filter(
    (id) => !own || id !== change.itemId,
  );
};

/** A thing not made yet has no live value, so no handler is asked for it. */
const readNow = async (
  handler: SuggestionHandler,
  target: SuggestionTarget,
  newValue: Json,
  reads?: SharedReads,
): Promise<Json | undefined> =>
  findPlaceholders(target.itemId).length > 0
    ? null
    : handler.readLive(target, newValue, reads);

/** Placeholder -> real id, for the given ones that have been approved. */
async function madeIds(placeholders: string[]): Promise<Map<string, string>> {
  if (placeholders.length === 0) return new Map();
  const rows = await dbClient.suggestion.findMany({
    where: {
      itemId: { in: placeholders },
      field: CREATE_FIELD,
      status: 'APPROVED',
      resultId: { not: null },
    },
    select: { itemId: true, resultId: true },
  });
  return new Map(rows.map((row) => [row.itemId, row.resultId!]));
}

const parentsOf = async (id: string): Promise<Suggestion[]> =>
  (
    await dbClient.suggestion.findUnique({
      where: { id },
      select: { parents: true },
    })
  )?.parents ?? [];

export type SuggestInput = SuggestionTarget & {
  author: Person;
  action: string;
  newValue: unknown;
  /** Suggestions saved together share one; a new one is made otherwise. */
  groupId?: string;
  /**
   * A waiting suggestion of the same author this one depends on, on top of
   * those its placeholders name.
   */
  parentId?: string;
};

/**
 * Children of a replaced row move to the new one, and everything below takes
 * over the change of what contains it.
 */
async function relinkChildren(
  tx: Prisma.TransactionClient,
  replaced: Suggestion[],
  created: Suggestion,
): Promise<void> {
  const replacedIds = replaced.map((row) => row.id);
  const children = await tx.suggestion.findMany({
    where: {
      parents: { some: { id: { in: replacedIds } } },
      status: 'WAITING',
      id: { notIn: replacedIds },
    },
    select: { id: true },
  });
  if (children.length === 0) return;
  for (const { id } of children) {
    await tx.suggestion.update({
      where: { id },
      data: {
        parents: {
          disconnect: replacedIds.map((old) => ({ id: old })),
          connect: { id: created.id },
        },
        groupId: created.groupId,
      },
    });
  }

  const before = new Set(replaced.flatMap((row) => row.scopeKeys));
  const gone = [...before].filter((key) => !created.scopeKeys.includes(key));
  const added = created.scopeKeys.filter((key) => !before.has(key));
  if (gone.length === 0 && added.length === 0) return;
  const seen = new Set<string>();
  let level = children.map((child) => child.id);
  while (level.length > 0) {
    const rows = await tx.suggestion.findMany({
      where: { id: { in: level } },
      select: {
        id: true,
        scopeKeys: true,
        children: { where: { status: 'WAITING' }, select: { id: true } },
      },
    });
    for (const row of rows) {
      seen.add(row.id);
      await tx.suggestion.update({
        where: { id: row.id },
        data: {
          scopeKeys: [
            ...new Set([
              ...row.scopeKeys.filter((key) => !gone.includes(key)),
              ...added,
            ]),
          ],
        },
      });
    }
    level = rows
      .flatMap((row) => row.children.map((child) => child.id))
      .filter((id) => !seen.has(id));
  }
}

async function insertSuggestion(
  tx: Prisma.TransactionClient,
  input: SuggestInput & { replacesId?: string },
  keys: SuggestionKeys,
  oldValue: Json,
  newValue: Json,
): Promise<SuggestionOutcome> {
  const { author, action, itemType, itemId, field } = input;
  let lockKeys = [...new Set(keys.lockKeys)];
  let scopeKeys = [...new Set(keys.scopeKeys)];
  const deletesKeys = [...new Set(keys.deletesKeys ?? [])];

  const locks = await tx.suggestionLock.findMany({
    where: { key: { in: lockKeys } },
    include: { suggestion: true },
  });
  const nameClash = locks.find(
    (l) =>
      keys.nameKeys?.includes(l.key) &&
      l.suggestionId !== input.replacesId &&
      (l.suggestion.itemType !== itemType || l.suggestion.itemId !== itemId),
  );
  // Nor is the creation of another thing: its children would be left behind.
  const otherCreation = locks.find(
    (l) => createsThing(l.suggestion) && l.suggestion.itemId !== itemId,
  );
  const clash = nameClash ?? otherCreation;
  if (clash) {
    return no('HELD_BY_OTHER', { heldBy: clash.suggestion.authorName });
  }
  const byId = new Map(locks.map((l) => [l.suggestion.id, l.suggestion]));
  if (input.replacesId != null) {
    // A correction may change the lock keys (a new name), so name the row.
    const corrected = await tx.suggestion.findUnique({
      where: { id: input.replacesId },
    });
    if (corrected?.status !== 'WAITING') return no('NOT_WAITING');
    byId.set(corrected.id, corrected);
  }
  // Other fields of the same thing (a base price and the variants naming it)
  // never replace each other, in one Save or the next: a shared lock stays
  // with the first.
  const siblings = new Set(
    [...byId.values()]
      .filter(
        (row) =>
          row.authorId === author.id &&
          row.itemType === itemType &&
          row.itemId === itemId &&
          row.field !== field,
      )
      .map((row) => row.id),
  );
  siblings.forEach((id) => byId.delete(id));
  const shared = locks.filter((l) => siblings.has(l.suggestionId));
  lockKeys = lockKeys.filter((key) => !shared.some((l) => l.key === key));
  const holders = [...byId.values()];
  const other = holders.find((row) => row.authorId !== author.id);
  if (other) return no('HELD_BY_OTHER', { heldBy: other.authorName });
  const busy = holders.find((row) => row.status === 'APPLYING');
  if (busy) return no('BEING_APPLIED', { suggestion: busy });

  const same = holders.find(
    (row) =>
      row.action === action &&
      row.itemType === itemType &&
      row.itemId === itemId &&
      row.field === field &&
      canonical(row.newValue) === canonical(newValue),
  );
  // A deletion asked for again after the contents changed is a new card: the
  // old one would only turn out outdated.
  const current =
    same &&
    (deletesKeys.length === 0 ||
      canonical(same.oldValue) === canonical(oldValue));
  if (same && current && holders.length === 1) {
    return { ok: true, suggestion: same, unchanged: true };
  }
  const replacedIds = holders.map((row) => row.id);
  const original =
    holders.find((row) => row.id === input.replacesId) ?? holders[0];

  // A correction keeps the parents its own content did not name.
  let asked = input.parentId != null ? [input.parentId] : [];
  if (input.parentId == null && original) {
    const named = neededBy(original);
    const linked = await tx.suggestion.findUnique({
      where: { id: original.id },
      select: { parents: true },
    });
    asked = (linked?.parents ?? [])
      .filter((p) => !createsThing(p) || !named.includes(p.itemId))
      .map((p) => p.id);
  }
  const parents = new Map<string, Suggestion>();
  const usable = {
    authorId: author.id,
    status: 'WAITING' as const,
    expiresAt: { gt: new Date() },
  };
  for (const id of asked) {
    const parent = await tx.suggestion.findUnique({ where: { id } });
    // Only a named parent is insisted on; a kept one may have been approved.
    if (
      input.parentId != null &&
      (parent?.status !== 'WAITING' || parent.authorId !== author.id)
    ) {
      return no('PARENT_NOT_WAITING');
    }
    if (parent) parents.set(parent.id, parent);
  }
  for (const placeholder of neededBy({ ...input, newValue })) {
    const parent = await tx.suggestion.findFirst({
      where: { ...usable, itemId: placeholder, field: CREATE_FIELD },
    });
    if (!parent) return no('PARENT_NOT_WAITING');
    parents.set(parent.id, parent);
  }

  if (replacedIds.length > 0 && parents.size > 0) {
    // Nothing may come to depend on itself.
    const below = new Set(replacedIds);
    for (const id of replacedIds) {
      (await waitingDependents(id)).forEach((row) => below.add(row.id));
    }
    const circle = [...parents.keys()].filter((id) => below.has(id));
    if (input.parentId != null && replacedIds.includes(input.parentId)) {
      parents.delete(input.parentId);
    } else if (circle.length > 0) {
      return no('REFUSED', { reason: 'Conflicting changes' });
    }
  }
  scopeKeys = [
    ...new Set([
      ...scopeKeys,
      ...[...parents.values()].flatMap((parent) => parent.scopeKeys),
    ]),
  ];

  const unfinished: Prisma.SuggestionWhereInput = {
    status: { in: UNFINISHED },
    id: { notIn: replacedIds },
  };
  const deleteWaiting = await tx.suggestion.findFirst({
    where: { ...unfinished, deletesKeys: { hasSome: scopeKeys } },
  });
  if (deleteWaiting) {
    return no('DELETE_WAITING', { heldBy: deleteWaiting.authorName });
  }
  if (deletesKeys.length > 0) {
    const inside = await tx.suggestion.findFirst({
      where: { ...unfinished, scopeKeys: { hasSome: deletesKeys } },
    });
    if (inside) return no('INSIDE_WAITING', { heldBy: inside.authorName });
  }

  const waiting = await tx.suggestion.count({
    where: {
      authorId: author.id,
      status: 'WAITING',
      id: { notIn: replacedIds },
    },
  });
  if (waiting >= MAX_WAITING_PER_AUTHOR) return no('TOO_MANY_WAITING');

  // A child joins its parents; a correction stays where the original was.
  const parentGroups = [...parents.values()].map((parent) => parent.groupId);
  const groupId =
    parentGroups[0] ?? original?.groupId ?? input.groupId ?? randomUUID();
  if (parentGroups.length > 0) {
    // One group: the other parents', and what this Save already stored.
    const others = [...parentGroups, input.groupId, original?.groupId].filter(
      (id): id is string => id != null && id !== groupId,
    );
    await tx.suggestion.updateMany({
      where: { groupId: { in: others } },
      data: { groupId },
    });
  }

  if (replacedIds.length > 0) {
    // Conditional: an approval may have claimed one since it was read.
    const { count } = await tx.suggestion.updateMany({
      where: { id: { in: replacedIds }, status: 'WAITING' },
      data: { status: 'REPLACED', decidedAt: new Date() },
    });
    if (count !== replacedIds.length) {
      throw new Refusal(no('BEING_APPLIED'));
    }
    await tx.suggestionLock.deleteMany({
      where: { suggestionId: { in: replacedIds } },
    });
  }

  const created = await tx.suggestion.create({
    data: {
      authorId: author.id,
      authorName: author.name,
      action,
      itemType,
      itemId,
      field,
      oldValue: toJson(oldValue),
      newValue: toJson(newValue),
      groupId,
      parents: { connect: [...parents.keys()].map((id) => ({ id })) },
      scopeKeys,
      deletesKeys,
      expiresAt: new Date(Date.now() + SUGGESTION_TTL_MS),
      locks: { create: lockKeys.map((key) => ({ key })) },
    },
  });
  if (replacedIds.length > 0) {
    await relinkChildren(tx, holders, created);
  }
  return { ok: true, suggestion: created, replaced: replacedIds };
}

type Prepared = {
  input: SuggestInput & { replacesId?: string };
  keys: SuggestionKeys;
  oldValue: Json;
  newValue: Json;
};

/** Everything about one change that only needs reading. */
async function prepare(
  input: SuggestInput & { replacesId?: string },
  alongside: ProposedChange[] = [],
): Promise<Prepared | Refused> {
  const handler = getSuggestionHandler(input.action);
  if (!handler) return no('UNKNOWN_ACTION');
  // A thing approved in the meantime goes by its real id.
  const made = await madeIds(
    neededBy({ ...input, newValue: plain(input.newValue) }),
  );
  if (createsThing(input) && (await madeIds([input.itemId])).size > 0) {
    return no('NOT_WAITING');
  }
  const target: SuggestionTarget = {
    itemType: input.itemType,
    itemId: replacePlaceholders(input.itemId, made),
    field: input.field,
  };
  const newValue = replacePlaceholders(plain(input.newValue), made);

  const live = await readNow(handler, target, newValue);
  if (live === undefined) return no('ITEM_NOT_FOUND');
  const oldValue = plain(live);
  if (equalBy(handler, oldValue, newValue)) return no('NOTHING_TO_SUGGEST');
  // Only one's own uploads, and only while they are there.
  for (const ref of findWaitingRefs(newValue)) {
    if (
      waitingRefOwner(ref) !== input.author.id ||
      !(await waitingImageExists(ref))
    ) {
      return no('REFUSED', { reason: 'Picture not found' });
    }
  }
  const refusal = await handler.validate(
    target,
    newValue,
    'suggest',
    alongside,
  );
  if (refusal != null) return no('REFUSED', { reason: refusal });
  const keys = await handler.keys(target, newValue);
  if (keys.lockKeys.length === 0) {
    throw new Error(`Suggestion handler ${input.action} returned no lock key`);
  }
  return { input: { ...input, ...target }, keys, oldValue, newValue };
}

/**
 * So that nothing over keeps its field, or a deletion its contents, until the
 * job runs.
 */
async function closeStale(): Promise<void> {
  await failStuckSuggestions();
  await expireSuggestions();
}

/**
 * One transaction, one save at a time, so the replace, cap and deletion checks
 * cannot be raced. A handful of staff write here. A thrown `Refusal` rolls
 * everything back.
 */
async function writeLocked<T>(
  write: (tx: Prisma.TransactionClient) => Promise<T>,
  timeout = 10_000,
): Promise<T | Refused> {
  try {
    return await dbClient.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('suggestions'))`;
        return write(tx);
      },
      { maxWait: 10_000, timeout },
    );
  } catch (error) {
    if (error instanceof Refusal) return error.outcome;
    // The lock table's primary key, should anything get past the checks.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return no('HELD_BY_OTHER');
    }
    throw error;
  }
}

async function submit(
  input: SuggestInput & { replacesId?: string },
): Promise<SuggestionOutcome> {
  const prepared = await prepare(input);
  if ('ok' in prepared) return prepared;
  const { keys, oldValue, newValue } = prepared;
  await closeStale();
  return writeLocked<SuggestionOutcome>((tx) =>
    insertSuggestion(tx, prepared.input, keys, oldValue, newValue),
  );
}

export type BatchOutcome =
  | { ok: true; suggestions: Suggestion[]; replaced: string[] }
  | Refused;

/**
 * Several changes of one Save, sharing a group: all of them or none. A change
 * that already is the live value is left out, so `suggestions` may be empty.
 */
export async function suggestChanges(
  inputs: Omit<SuggestInput, 'groupId' | 'parentId'>[],
): Promise<BatchOutcome> {
  if (inputs.length > MAX_WAITING_PER_AUTHOR) return no('TOO_MANY_WAITING');
  let groupId: string = randomUUID();
  const prepared: Prepared[] = [];
  for (const [index, input] of inputs.entries()) {
    const one = await prepare({ ...input, groupId }, inputs.slice(0, index));
    if (!('ok' in one)) prepared.push(one);
    else if (one.code !== 'NOTHING_TO_SUGGEST') return one;
  }
  if (prepared.length === 0) {
    return { ok: true, suggestions: [], replaced: [] };
  }
  await closeStale();

  return writeLocked<BatchOutcome>(async (tx) => {
    const suggestions: Suggestion[] = [];
    const replaced: string[] = [];
    for (const { input, keys, oldValue, newValue } of prepared) {
      const outcome = await insertSuggestion(
        tx,
        { ...input, groupId },
        keys,
        oldValue,
        newValue,
      );
      if (outcome.ok === false) throw new Refusal(outcome);
      const created = new Set(suggestions.map((row) => row.id));
      // One change of this Save must never silently replace another.
      if (outcome.replaced?.some((id) => created.has(id))) {
        throw new Refusal(no('REFUSED', { reason: 'Conflicting changes' }));
      }
      // A child of an older suggestion moves the Save into that group.
      if (neededBy(outcome.suggestion).length > 0) {
        groupId = outcome.suggestion.groupId;
      }
      suggestions.push(outcome.suggestion);
      replaced.push(...(outcome.replaced ?? []));
    }
    // Read again: a later change may have merged an earlier one's group.
    const now = await tx.suggestion.findMany({
      where: { id: { in: suggestions.map((row) => row.id) } },
    });
    return {
      ok: true,
      suggestions: suggestions.map(
        (row) => now.find((one) => one.id === row.id)!,
      ),
      replaced,
    };
  }, 60_000);
}

/**
 * A Helper's Save. The same Helper replaces their own waiting suggestion for
 * the same thing; anyone else's is refused with their name.
 */
export function suggestChange(input: SuggestInput): Promise<SuggestionOutcome> {
  return submit(input);
}

/** A Helper changes the wanted value of their own waiting suggestion. */
export async function correctSuggestion(
  id: string,
  author: Person,
  newValue: unknown,
): Promise<SuggestionOutcome> {
  const row = await find(id);
  if (!row || row.authorId !== author.id) return no('NOT_FOUND');
  if (row.status !== 'WAITING') return no('NOT_WAITING', { suggestion: row });
  return submit({
    author,
    action: row.action,
    ...targetOf(row),
    newValue,
    replacesId: row.id,
  });
}

export async function withdrawSuggestion(
  id: string,
  authorId: string,
): Promise<SuggestionOutcome> {
  const row = await find(id);
  if (!row || row.authorId !== authorId) return no('NOT_FOUND');
  const moved = await move(id, ['WAITING'], {
    status: 'WITHDRAWN',
    decidedAt: new Date(),
  });
  const suggestion = (await find(id))!;
  return moved ? { ok: true, suggestion } : no('NOT_WAITING', { suggestion });
}

/** For the "this also rejects N others" warning: children of children too. */
export async function countWaitingChildren(id: string): Promise<number> {
  return (await waitingDependents(id)).length;
}

async function ancestorsOf(id: string): Promise<Suggestion[]> {
  const found = new Map<string, Suggestion>();
  let level = [id];
  while (level.length > 0) {
    const next: string[] = [];
    for (const child of level) {
      for (const parent of await parentsOf(child)) {
        if (!found.has(parent.id)) {
          found.set(parent.id, parent);
          next.push(parent.id);
        }
      }
    }
    level = next;
  }
  return [...found.values()];
}

/**
 * Puts the real ids of approved things into a row that still names them by
 * placeholder, and reads the old value once its own thing exists. Safe to call
 * any number of times; returns the row as it is afterwards.
 */
async function rebase(row: Suggestion): Promise<Suggestion> {
  const ids = new Map(
    (await ancestorsOf(row.id))
      .filter(
        (p) => createsThing(p) && p.status === 'APPROVED' && p.resultId != null,
      )
      .map((p) => [p.itemId, p.resultId!]),
  );
  // Its own placeholder is never an ancestor's, so a creation keeps it.
  const itemId = replacePlaceholders(row.itemId, ids);
  const newValue = replacePlaceholders(row.newValue, ids);
  const scopeKeys = replacePlaceholders(row.scopeKeys, ids);
  const deletesKeys = replacePlaceholders(row.deletesKeys, ids);
  const locks = await dbClient.suggestionLock.findMany({
    where: { suggestionId: row.id },
  });
  const oldKeys = locks.map((lock) => lock.key);
  const lockKeys = replacePlaceholders(oldKeys, ids);
  const before = [row.itemId, row.newValue, row.scopeKeys, row.deletesKeys];
  if (
    canonical(plain([...before, oldKeys])) ===
    canonical(plain([itemId, newValue, scopeKeys, deletesKeys, lockKeys]))
  ) {
    return row;
  }

  let oldValue: Json | undefined;
  const handler = getSuggestionHandler(row.action);
  if (
    handler &&
    findPlaceholders(row.itemId).length > 0 &&
    findPlaceholders(itemId).length === 0 &&
    !createsThing(row)
  ) {
    const live = await handler.readLive({ ...targetOf(row), itemId }, newValue);
    // A thing already gone is found again by the approval, as outdated.
    if (live !== undefined) oldValue = plain(live);
  }

  await writeLocked(async (tx) => {
    const { count } = await tx.suggestion.updateMany({
      where: { id: row.id, status: { in: UNFINISHED } },
      data: {
        itemId,
        newValue: toJson(newValue),
        scopeKeys,
        deletesKeys,
        ...(oldValue === undefined ? {} : { oldValue: toJson(oldValue) }),
      },
    });
    if (count === 0) return;
    await tx.suggestionLock.deleteMany({ where: { suggestionId: row.id } });
    // A key taken meanwhile under the real id stays with whoever took it.
    await tx.suggestionLock.createMany({
      data: lockKeys.map((key) => ({ key, suggestionId: row.id })),
      skipDuplicates: true,
    });
  });
  return (await find(row.id))!;
}

/** After a creation is approved, everything waiting below it. */
async function rebaseDependents(id: string): Promise<void> {
  for (const row of await waitingDependents(id)) {
    try {
      await rebase(row);
    } catch (error) {
      // Done again when the row is refreshed or approved.
      console.warn('[suggestions] could not rebase', row.id, error);
    }
  }
}

/** How a child is closed when a parent of it can no longer be applied. */
const closedBy = (parent: Suggestion): SuggestionStatus =>
  parent.status === 'FAILED' ? 'OUTDATED' : parent.status;

const notApproved = (parent: Suggestion): boolean =>
  !['APPROVED', 'ALREADY_DONE'].includes(parent.status);

/** Rejecting a parent rejects its children. */
export async function rejectSuggestion(
  id: string,
  decider: Person,
  reason?: string,
): Promise<SuggestionOutcome> {
  // A row that is already over must not be turned into a rejected one.
  await failStuckSuggestions();
  await expireSuggestions();
  const dependents = await waitingDependents(id);
  const decidedAt = new Date();
  const moved = await move(id, ['WAITING'], {
    status: 'REJECTED',
    deciderId: decider.id,
    deciderName: decider.name,
    decidedAt,
    reason: reason?.trim() || null,
  });
  if (moved) {
    // Only those this call closed: a child may have been decided meanwhile.
    const declined = await dbClient.suggestion.findMany({
      where: {
        id: { in: [id, ...dependents.map((row) => row.id)] },
        status: 'REJECTED',
        decidedAt,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    await recordSuggestionsDeclined(declined, decider);
  }
  const suggestion = await find(id);
  if (!suggestion) return no('NOT_FOUND');
  return moved ? { ok: true, suggestion } : no('NOT_WAITING', { suggestion });
}

/** Clears an outdated or failed card; the row stays in the history. */
export async function dismissSuggestion(
  id: string,
): Promise<SuggestionOutcome> {
  const { count } = await dbClient.suggestion.updateMany({
    where: {
      id,
      status: { in: ['OUTDATED', 'FAILED'] },
      dismissedAt: null,
    },
    data: { dismissedAt: new Date() },
  });
  const suggestion = await find(id);
  if (!suggestion) return no('NOT_FOUND');
  return count > 0
    ? { ok: true, suggestion }
    : no('NOT_WAITING', { suggestion });
}

export type ApproveOptions = {
  revalidator: Revalidatable;
  /** The admin answered "Are you sure?" to a big price change. */
  confirmed?: boolean;
};

export async function approveSuggestion(
  id: string,
  decider: Person,
  { revalidator, confirmed = false }: ApproveOptions,
): Promise<SuggestionOutcome> {
  await failStuckSuggestions();
  let row = await find(id);
  if (!row) return no('NOT_FOUND');
  if (row.status !== 'WAITING') return no('NOT_WAITING', { suggestion: row });
  if (row.expiresAt <= new Date()) {
    await expire(id);
    return no('EXPIRED', { suggestion: (await find(id))! });
  }

  // The claim: from here only this call may decide the row.
  const claimed = await move(id, ['WAITING'], {
    status: 'APPLYING',
    applyingSince: new Date(),
    deciderId: decider.id,
    deciderName: decider.name,
  });
  if (!claimed) {
    return no('NOT_WAITING', { suggestion: (await find(id))! });
  }

  const answer = async (code: SuggestionCode, reason?: string) =>
    no(code, { reason, suggestion: (await find(id))! });
  const before = row.failureReason;
  const release = async (code: SuggestionCode, reason?: string) => {
    await move(id, ['APPLYING'], {
      status: 'WAITING',
      applyingSince: null,
      deciderId: null,
      deciderName: null,
      failureReason: code === 'CONFIRM_REQUIRED' ? before : reason ?? null,
    });
    return answer(code, reason);
  };
  const close = async (
    status: SuggestionStatus,
    code: SuggestionCode,
    extra: Prisma.SuggestionUpdateManyMutationInput = {},
  ) => {
    await move(id, ['APPLYING'], {
      ...extra,
      status,
      deciderId: decider.id,
      deciderName: decider.name,
      decidedAt: new Date(),
    });
    return answer(code);
  };

  let handler: SuggestionHandler;
  let parentResultId: string | null = null;
  let target: SuggestionTarget;
  // Everything up to `apply` only reads, so an error leaves the card waiting.
  try {
    const parents = await parentsOf(id);
    const dead = parents.find((p) => DEAD_PARENT.includes(p.status));
    if (dead) return await close(closedBy(dead), 'PARENT_CLOSED');
    if (parents.some(notApproved)) {
      return await release('PARENT_NOT_APPROVED');
    }
    parentResultId = parents.find((p) => p.resultId)?.resultId ?? null;
    row = await rebase(row);
    target = targetOf(row);
    // A creation that gave no id leaves nothing to apply this to.
    if (neededBy(row).length > 0) {
      return await release('APPLY_REFUSED', CHECK_FAILED);
    }

    const found = getSuggestionHandler(row.action);
    if (!found) return await release('UNKNOWN_ACTION');
    handler = found;

    const current = await readNow(handler, target, row.newValue);
    if (current === undefined) return await close('OUTDATED', 'OUTDATED');
    const live = plain(current);
    if (equalBy(handler, live, row.newValue)) {
      return await close('ALREADY_DONE', 'ALREADY_DONE');
    }
    if (!equalBy(handler, live, row.oldValue)) {
      return await close('OUTDATED', 'OUTDATED', { liveValue: toJson(live) });
    }
    const refusal = await handler.validate(target, row.newValue, 'approve');
    if (refusal != null) return await release('APPLY_REFUSED', refusal);
    if (
      !confirmed &&
      (await handler.needsConfirm?.(live, row.newValue, target))
    ) {
      return await release('CONFIRM_REQUIRED');
    }
  } catch (error) {
    console.error('[suggestions] could not check before applying:', error);
    // A key for the card; the error itself is only for the log above.
    return release('APPLY_REFUSED', CHECK_FAILED);
  }

  try {
    const result = await handler.apply(target, row.newValue, {
      suggestionId: id,
      actor: decider,
      author: { id: row.authorId, name: row.authorName },
      activityMeta: {
        suggestionId: id,
        suggestedById: row.authorId,
        suggestedBy: row.authorName,
        approvedBy: decider.name,
      },
      revalidator,
      parentResultId,
    });
    if (result.ok === false)
      return await release('APPLY_REFUSED', result.reason);
    const made = result.resultId != null && createsThing(target);
    // Also from FAILED: a very slow apply may have been written off as stuck.
    await move(id, ['APPLYING', 'FAILED'], {
      status: 'APPROVED',
      resultId: result.resultId ?? null,
      ...(result.stored !== undefined && { newValue: toJson(result.stored) }),
      failureReason: null,
      deciderId: decider.id,
      deciderName: decider.name,
      decidedAt: new Date(),
    });
    // Never throws, so it cannot turn an applied change into a failed one.
    if (made) {
      await rebaseDependents(id).catch((error) =>
        console.warn('[suggestions] could not rebase below', id, error),
      );
    }
    return { ok: true, suggestion: (await find(id))! };
  } catch (error) {
    console.error('[suggestions] applying failed:', error);
    await move(id, ['APPLYING'], {
      status: 'FAILED',
      failureReason: message(error),
      decidedAt: new Date(),
    });
    return answer('FAILED', message(error));
  }
}

export type BulkResult = { id: string; outcome: SuggestionOutcome };

/** The longest chain of parents above each row, selected or not. */
async function chainDepths(ids: string[]): Promise<Map<string, number>> {
  const known = new Map<string, number>();
  const depth = async (id: string): Promise<number> => {
    let found = known.get(id);
    if (found === undefined) {
      found = 0;
      for (const parent of await parentsOf(id)) {
        found = Math.max(found, (await depth(parent.id)) + 1);
      }
      known.set(id, found);
    }
    return found;
  };
  for (const id of ids) await depth(id);
  return known;
}

/**
 * Up to 20 at once, parents before their children and sale prices after the
 * other fields: a sale may only fit under the new price. Deletions and changes that
 * need a second "Are you sure?" are left waiting unless `confirmed` names them.
 */
export async function approveSuggestions(
  ids: string[],
  decider: Person,
  {
    revalidator,
    confirmed = [],
  }: Pick<ApproveOptions, 'revalidator'> & { confirmed?: string[] },
): Promise<BulkResult[] | 'TOO_MANY_AT_ONCE'> {
  const unique = [...new Set(ids)];
  if (unique.length > MAX_BULK) return 'TOO_MANY_AT_ONCE';
  const rows = await dbClient.suggestion.findMany({
    where: { id: { in: unique } },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const depths = await chainDepths(unique);
  const ordered = [...unique].sort(
    (a, b) =>
      depths.get(a)! - depths.get(b)! ||
      Number(byId.get(a)?.field === 'salePriceTmt') -
        Number(byId.get(b)?.field === 'salePriceTmt') ||
      (byId.get(a)?.createdAt.getTime() ?? 0) -
        (byId.get(b)?.createdAt.getTime() ?? 0),
  );

  const results: BulkResult[] = [];
  for (const id of ordered) {
    const row = byId.get(id);
    let outcome: SuggestionOutcome;
    try {
      outcome =
        row?.status === 'WAITING' &&
        row.deletesKeys.length > 0 &&
        !confirmed.includes(id)
          ? no('ONE_BY_ONE', { suggestion: row })
          : await approveSuggestion(id, decider, {
              revalidator,
              confirmed: confirmed.includes(id),
            });
    } catch (error) {
      // The others' results must still reach the admin. Never retried.
      console.error('[suggestions] bulk approval failed for', id, error);
      outcome = no('ERROR', { reason: message(error) });
    }
    if (outcome.ok === false && outcome.code === 'CONFIRM_REQUIRED') {
      outcome = no('ONE_BY_ONE', { suggestion: outcome.suggestion });
    }
    results.push({ id, outcome });
  }
  return results;
}

/**
 * The deepest go first, so a parent selected with all its children needs no
 * `withChildren`, and every selected row gets its own result.
 */
export async function rejectSuggestions(
  ids: string[],
  decider: Person,
  reason?: string,
  { withChildren = false }: { withChildren?: boolean } = {},
): Promise<BulkResult[] | 'TOO_MANY_AT_ONCE'> {
  const unique = [...new Set(ids)];
  if (unique.length > MAX_BULK) return 'TOO_MANY_AT_ONCE';
  const results: BulkResult[] = [];
  const depths = await chainDepths(unique);
  const ordered = [...unique].sort((a, b) => depths.get(b)! - depths.get(a)!);
  // So that an expired child does not count as waiting.
  await failStuckSuggestions();
  await expireSuggestions();
  for (const id of ordered) {
    let outcome: SuggestionOutcome;
    try {
      const dependents = withChildren ? [] : await waitingDependents(id);
      const row = dependents.length > 0 ? await find(id) : null;
      outcome =
        row?.status === 'WAITING'
          ? no('HAS_WAITING_CHILDREN', {
              waitingChildren: dependents.length,
              dependents,
              suggestion: row,
            })
          : await rejectSuggestion(id, decider, reason);
    } catch (error) {
      // As in bulk approval: the others' results must still come back.
      console.error('[suggestions] bulk rejection failed for', id, error);
      outcome = no('ERROR', { reason: message(error) });
    }
    results.push({ id, outcome });
  }
  return results;
}

/**
 * Brings waiting cards up to date: expired, stuck, already done or outdated by
 * a direct change. Call before listing them.
 */
export async function refreshSuggestions(
  where: Prisma.SuggestionWhereInput = {},
): Promise<void> {
  await failStuckSuggestions();
  await expireSuggestions();
  const rows = await dbClient.suggestion.findMany({
    where: { AND: [where, { status: 'WAITING' }] },
    include: { parents: true },
    orderBy: { createdAt: 'asc' },
  });
  const shared = sharedReads();
  for (const { parents, ...found } of rows) {
    const handler = getSuggestionHandler(found.action);
    const dead = parents.find((p) => DEAD_PARENT.includes(p.status));
    // Saved just as its parent was being closed.
    if (dead) {
      await move(found.id, ['WAITING'], {
        status: closedBy(dead),
        decidedAt: new Date(),
      });
    } else if (handler && !parents.some(notApproved)) {
      // A child of a not yet approved parent has nothing live to compare with.
      try {
        // Without a parent there are no placeholders to replace.
        const row = parents.length > 0 ? await rebase(found) : found;
        const readRow = async (reads?: SharedReads) => {
          // Still naming a thing that was never made: left for the approval.
          const current =
            neededBy(row).length > 0
              ? row.oldValue
              : await readNow(handler, targetOf(row), row.newValue, reads);
          return current === undefined ? undefined : plain(current);
        };
        let live = await readRow(shared);
        // A rate changed since `shared` read it makes a price look edited by
        // hand, so a card is only closed on a fresh read.
        if (live === undefined || !equalBy(handler, live, row.oldValue)) {
          live = await readRow();
        }
        const decidedAt = new Date();
        if (live !== undefined && equalBy(handler, live, row.newValue)) {
          await move(row.id, ['WAITING'], {
            status: 'ALREADY_DONE',
            decidedAt,
          });
        } else if (
          live === undefined ||
          !equalBy(handler, live, row.oldValue)
        ) {
          await move(row.id, ['WAITING'], {
            status: 'OUTDATED',
            liveValue: live === undefined ? undefined : toJson(live),
            decidedAt,
          });
        }
      } catch (error) {
        console.warn('[suggestions] could not refresh', found.id, error);
      }
    }
  }
}
