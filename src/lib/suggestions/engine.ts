/* eslint-disable no-restricted-syntax, no-await-in-loop -- rows are decided
   one at a time on purpose: order matters and the VM is small. */
import { randomUUID } from 'node:crypto';

import dbClient from '@/lib/dbClient';
import type { Revalidatable } from '@/lib/revalidate';
import { Prisma, Suggestion, SuggestionStatus } from '@prisma/client';

import './handlers';
import { getSuggestionHandler } from './registry';
import type {
  Json,
  Person,
  ProposedChange,
  SuggestionHandler,
  SuggestionKeys,
  SuggestionTarget,
} from './types';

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
/** An approval still unfinished after this long is taken to have died. */
export const STUCK_APPLY_MS = 5 * 60 * 1000;

const UNFINISHED: SuggestionStatus[] = ['WAITING', 'APPLYING'];
/** A parent that ended like this can never be applied, so neither can a child. */
const DEAD_PARENT: SuggestionStatus[] = [
  'REJECTED',
  'WITHDRAWN',
  'OUTDATED',
  'EXPIRED',
  'FAILED',
];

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

/**
 * Moves a row out of `from` and, unless it goes on waiting or applying, frees
 * its locks and closes the children that can no longer be applied. False when
 * the row was not in `from` any more: someone else got there first.
 */
async function move(
  id: string,
  from: SuggestionStatus[],
  data: Prisma.SuggestionUpdateManyMutationInput & {
    status: SuggestionStatus;
  },
): Promise<boolean> {
  const finished = !UNFINISHED.includes(data.status);
  const moved = await dbClient.$transaction(async (tx) => {
    const { count } = await tx.suggestion.updateMany({
      where: { id, status: { in: from } },
      data,
    });
    if (count > 0 && finished) {
      await tx.suggestionLock.deleteMany({ where: { suggestionId: id } });
    }
    return count > 0;
  });

  if (moved && DEAD_PARENT.includes(data.status)) {
    const children = await dbClient.suggestion.findMany({
      where: { parentId: id, status: 'WAITING' },
      select: { id: true },
    });
    // A failed parent leaves its children outdated: they did not fail.
    const status = data.status === 'FAILED' ? 'OUTDATED' : data.status;
    for (const child of children) {
      await move(child.id, ['WAITING'], {
        status,
        deciderId: data.deciderId,
        deciderName: data.deciderName,
        decidedAt: data.decidedAt ?? new Date(),
        reason: data.reason,
      });
    }
  }
  return moved;
}

const expire = (id: string) =>
  move(id, ['WAITING'], { status: 'EXPIRED', decidedAt: new Date() });

/** Also used by the background job. Returns how many expired. */
export async function expireSuggestions(now = new Date()): Promise<number> {
  const rows = await dbClient.suggestion.findMany({
    where: { status: 'WAITING', expiresAt: { lte: now } },
    select: { id: true },
  });
  let count = 0;
  for (const { id } of rows) {
    if (await expire(id)) count += 1;
  }
  return count;
}

/**
 * Approvals that died mid-apply (crash, restart) become visibly FAILED. They
 * are never retried: the change may be half done.
 */
export async function failStuckSuggestions(now = new Date()): Promise<number> {
  const rows = await dbClient.suggestion.findMany({
    where: {
      status: 'APPLYING',
      applyingSince: { lte: new Date(now.getTime() - STUCK_APPLY_MS) },
    },
    select: { id: true },
  });
  let count = 0;
  for (const { id } of rows) {
    const failed = await move(id, ['APPLYING'], {
      status: 'FAILED',
      failureReason: 'Approval was interrupted; check the item by hand',
      decidedAt: now,
    });
    if (failed) count += 1;
  }
  return count;
}

export type SuggestInput = SuggestionTarget & {
  author: Person;
  action: string;
  newValue: unknown;
  /** Suggestions saved together share one; a new one is made otherwise. */
  groupId?: string;
  /** A waiting suggestion of the same author this one depends on. */
  parentId?: string;
};

async function insertSuggestion(
  tx: Prisma.TransactionClient,
  input: SuggestInput & { replacesId?: string },
  keys: SuggestionKeys,
  oldValue: Json,
  newValue: Json,
): Promise<SuggestionOutcome> {
  const { author, action, itemType, itemId, field } = input;
  let lockKeys = [...new Set(keys.lockKeys)];
  const scopeKeys = [...new Set(keys.scopeKeys)];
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
  if (nameClash) {
    return no('HELD_BY_OTHER', { heldBy: nameClash.suggestion.authorName });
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
  if (same && holders.length === 1) {
    return { ok: true, suggestion: same, unchanged: true };
  }
  const replacedIds = holders.map((row) => row.id);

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

  let { parentId } = input;
  let { groupId } = input;
  if (parentId != null) {
    const parent = await tx.suggestion.findUnique({ where: { id: parentId } });
    if (parent?.status !== 'WAITING' || parent.authorId !== author.id) {
      return no('PARENT_NOT_WAITING');
    }
    groupId = parent.groupId;
  } else if (holders.length > 0) {
    // A correction stays where the original was.
    const original =
      holders.find((row) => row.id === input.replacesId) ?? holders[0];
    parentId = original.parentId ?? undefined;
    groupId = original.groupId;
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
      groupId: groupId ?? randomUUID(),
      parentId,
      scopeKeys,
      deletesKeys,
      expiresAt: new Date(Date.now() + SUGGESTION_TTL_MS),
      locks: { create: lockKeys.map((key) => ({ key })) },
    },
  });
  if (replacedIds.length > 0) {
    await tx.suggestion.updateMany({
      where: { parentId: { in: replacedIds }, status: 'WAITING' },
      data: { parentId: created.id },
    });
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
  const target: SuggestionTarget = {
    itemType: input.itemType,
    itemId: input.itemId,
    field: input.field,
  };
  const newValue = plain(input.newValue);

  const live = await handler.readLive(target, newValue);
  if (live === undefined) return no('ITEM_NOT_FOUND');
  const oldValue = plain(live);
  if (equalBy(handler, oldValue, newValue)) return no('NOTHING_TO_SUGGEST');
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
  return { input, keys, oldValue, newValue };
}

/** So an expired holder does not keep the field until the job runs. */
async function expireHolders(lockKeys: string[]): Promise<void> {
  const stale = await dbClient.suggestionLock.findMany({
    where: {
      key: { in: lockKeys },
      suggestion: { status: 'WAITING', expiresAt: { lte: new Date() } },
    },
  });
  for (const { suggestionId } of stale) {
    await expire(suggestionId);
  }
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
  await expireHolders(keys.lockKeys);
  return writeLocked<SuggestionOutcome>((tx) =>
    insertSuggestion(tx, input, keys, oldValue, newValue),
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
  const groupId = randomUUID();
  const prepared: Prepared[] = [];
  for (const [index, input] of inputs.entries()) {
    const one = await prepare({ ...input, groupId }, inputs.slice(0, index));
    if (!('ok' in one)) prepared.push(one);
    else if (one.code !== 'NOTHING_TO_SUGGEST') return one;
  }
  if (prepared.length === 0) {
    return { ok: true, suggestions: [], replaced: [] };
  }
  await expireHolders(prepared.flatMap(({ keys }) => keys.lockKeys));

  return writeLocked<BatchOutcome>(async (tx) => {
    const suggestions: Suggestion[] = [];
    const replaced: string[] = [];
    for (const { input, keys, oldValue, newValue } of prepared) {
      const outcome = await insertSuggestion(
        tx,
        input,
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
      suggestions.push(outcome.suggestion);
      replaced.push(...(outcome.replaced ?? []));
    }
    return { ok: true, suggestions, replaced };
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
  const children = await dbClient.suggestion.findMany({
    where: { parentId: id, status: 'WAITING' },
    select: { id: true },
  });
  const below = await Promise.all(
    children.map((child) => countWaitingChildren(child.id)),
  );
  return below.reduce((sum, count) => sum + count, children.length);
}

/** Rejecting a parent rejects its children. */
export async function rejectSuggestion(
  id: string,
  decider: Person,
  reason?: string,
): Promise<SuggestionOutcome> {
  // A row that is already over must not be turned into a rejected one.
  await failStuckSuggestions();
  await expireSuggestions();
  const moved = await move(id, ['WAITING'], {
    status: 'REJECTED',
    deciderId: decider.id,
    deciderName: decider.name,
    decidedAt: new Date(),
    reason: reason?.trim() || null,
  });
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
  const row = await find(id);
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
  const release = async (code: SuggestionCode, reason?: string) => {
    await move(id, ['APPLYING'], {
      status: 'WAITING',
      applyingSince: null,
      deciderId: null,
      deciderName: null,
      failureReason:
        code === 'CONFIRM_REQUIRED' ? row.failureReason : reason ?? null,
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
  const target = targetOf(row);
  // Everything up to `apply` only reads, so an error leaves the card waiting.
  try {
    if (row.parentId != null) {
      const parent = await find(row.parentId);
      if (parent && DEAD_PARENT.includes(parent.status)) {
        return await close(
          parent.status === 'FAILED' ? 'OUTDATED' : parent.status,
          'PARENT_CLOSED',
        );
      }
      if (parent && [...UNFINISHED, 'REPLACED'].includes(parent.status)) {
        return await release('PARENT_NOT_APPROVED');
      }
      parentResultId = parent?.resultId ?? null;
    }

    const found = getSuggestionHandler(row.action);
    if (!found) return await release('UNKNOWN_ACTION');
    handler = found;

    const current = await handler.readLive(target, row.newValue);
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
    return release('APPLY_REFUSED', message(error));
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
    // Also from FAILED: a very slow apply may have been written off as stuck.
    await move(id, ['APPLYING', 'FAILED'], {
      status: 'APPROVED',
      resultId: result.resultId ?? null,
      failureReason: null,
      deciderId: decider.id,
      deciderName: decider.name,
      decidedAt: new Date(),
    });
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

/**
 * Up to 20 at once, parents before their children. Deletions and changes that
 * need a second "Are you sure?" are left waiting, to be approved one by one.
 */
export async function approveSuggestions(
  ids: string[],
  decider: Person,
  { revalidator }: Pick<ApproveOptions, 'revalidator'>,
): Promise<BulkResult[] | 'TOO_MANY_AT_ONCE'> {
  const unique = [...new Set(ids)];
  if (unique.length > MAX_BULK) return 'TOO_MANY_AT_ONCE';
  const rows = await dbClient.suggestion.findMany({
    where: { id: { in: unique } },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const depth = (id: string): number => {
    const parentId = byId.get(id)?.parentId;
    return parentId != null && byId.has(parentId) ? depth(parentId) + 1 : 0;
  };
  const ordered = [...unique].sort(
    (a, b) =>
      depth(a) - depth(b) ||
      (byId.get(a)?.createdAt.getTime() ?? 0) -
        (byId.get(b)?.createdAt.getTime() ?? 0),
  );

  const results: BulkResult[] = [];
  for (const id of ordered) {
    const row = byId.get(id);
    let outcome: SuggestionOutcome;
    try {
      outcome =
        row?.status === 'WAITING' && row.deletesKeys.length > 0
          ? no('ONE_BY_ONE', { suggestion: row })
          : await approveSuggestion(id, decider, { revalidator });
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

/** How many selected-or-not ancestors are above a row. */
async function ancestorCount(id: string): Promise<number> {
  const parentId = (await find(id))?.parentId;
  return parentId != null ? 1 + (await ancestorCount(parentId)) : 0;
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
  const depths = new Map<string, number>();
  for (const id of unique) depths.set(id, await ancestorCount(id));
  const ordered = [...unique].sort((a, b) => depths.get(b)! - depths.get(a)!);
  // So that an expired child does not count as waiting.
  await failStuckSuggestions();
  await expireSuggestions();
  for (const id of ordered) {
    let outcome: SuggestionOutcome;
    try {
      const waitingChildren = withChildren ? 0 : await countWaitingChildren(id);
      const row = waitingChildren > 0 ? await find(id) : null;
      outcome =
        row?.status === 'WAITING'
          ? no('HAS_WAITING_CHILDREN', { waitingChildren, suggestion: row })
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
    include: { parent: { select: { status: true } } },
    orderBy: { createdAt: 'asc' },
  });
  for (const row of rows) {
    const handler = getSuggestionHandler(row.action);
    // A child of a not yet approved parent has nothing live to compare with.
    const childWaits =
      row.parent != null &&
      !['APPROVED', 'ALREADY_DONE'].includes(row.parent.status);
    if (handler && !childWaits) {
      try {
        const current = await handler.readLive(targetOf(row), row.newValue);
        const live = current === undefined ? undefined : plain(current);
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
        console.warn('[suggestions] could not refresh', row.id, error);
      }
    }
  }
}
