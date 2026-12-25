import { retentionCutoff } from '@/lib/adminActivityRetention';
import dbClient from '@/lib/dbClient';
import type { Prisma } from '@prisma/client';

import { UNFINISHED } from './lifecycle';

const DEFAULT_BATCH_SIZE = 500;
// One run removes at most 50k rows; a bigger backlog waits for the next run.
const DEFAULT_MAX_BATCHES = 100;

/**
 * Deletes decided suggestions older than the 13 months history is kept, by when
 * they were decided, in small batches. Waiting and applying rows are never
 * touched, nor is a parent that such a row still depends on (approval reads its
 * result). A decided child that outlives its parent just loses the link.
 */
export async function pruneSuggestionHistory({
  now = new Date(),
  batchSize = DEFAULT_BATCH_SIZE,
  maxBatches = DEFAULT_MAX_BATCHES,
}: { now?: Date; batchSize?: number; maxBatches?: number } = {}): Promise<{
  deleted: number;
  batches: number;
}> {
  const where: Prisma.SuggestionWhereInput = {
    status: { notIn: UNFINISHED },
    decidedAt: { lt: retentionCutoff(now) },
    children: { none: { status: { in: UNFINISHED } } },
  };
  let deleted = 0;
  let batches = 0;

  /* eslint-disable no-await-in-loop -- each batch shrinks what the next sees */
  while (batches < maxBatches) {
    const rows = await dbClient.suggestion.findMany({
      where,
      select: { id: true },
      orderBy: { decidedAt: 'asc' },
      take: batchSize,
    });
    if (rows.length === 0) break;
    const { count } = await dbClient.suggestion.deleteMany({
      where: { ...where, id: { in: rows.map(({ id }) => id) } },
    });
    batches += 1;
    deleted += count;
    if (rows.length < batchSize) break;
  }
  /* eslint-enable no-await-in-loop */

  return { deleted, batches };
}
