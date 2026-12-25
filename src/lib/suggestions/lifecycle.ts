/* eslint-disable no-restricted-syntax, no-await-in-loop -- rows are decided
   one at a time on purpose: order matters and the VM is small. */
import dbClient from '@/lib/dbClient';
import type { Prisma, SuggestionStatus } from '@prisma/client';

/**
 * The status changes that need no handler. Kept apart from the engine so the
 * batch runner does not load the shop's write code (and its memory) for them.
 */

/** An approval still unfinished after this long is taken to have died. */
export const STUCK_APPLY_MS = 5 * 60 * 1000;

export const UNFINISHED: SuggestionStatus[] = ['WAITING', 'APPLYING'];
/** A parent that ended like this can never be applied, so neither can a child. */
export const DEAD_PARENT: SuggestionStatus[] = [
  'REJECTED',
  'WITHDRAWN',
  'OUTDATED',
  'EXPIRED',
  'FAILED',
];

/**
 * Moves a row out of `from` and, unless it goes on waiting or applying, frees
 * its locks and closes the children that can no longer be applied. False when
 * the row was not in `from` any more: someone else got there first.
 */
export async function move(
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

export const expire = (id: string) =>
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
