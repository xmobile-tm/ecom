import { PrismaClient, SuggestionStatus } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type * as Retention from '@/lib/suggestions/retention';
import type * as Job from '../../scripts/batch-runner/jobs/suggestions-cleanup';

import { addNamedUsers, removeNamedUsers } from './shared/named-users';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

const ann = { id: 'helper', name: 'Ann' };
const now = new Date('2026-12-25T12:00:00Z');
const minutesAgo = (n: number) => new Date(now.getTime() - n * 60_000);
const longAgo = new Date('2025-11-20T00:00:00Z'); // over 13 months
const recently = new Date('2025-12-20T00:00:00Z'); // under 13 months

describe('Suggestion clean-up (integration)', () => {
  let prisma: PrismaClient;
  let job: typeof Job;
  let retention: typeof Retention;

  const add = (
    id: string,
    status: SuggestionStatus,
    extra: {
      decidedAt?: Date;
      createdAt?: Date;
      expiresAt?: Date;
      applyingSince?: Date;
      parentId?: string;
      lock?: boolean;
    } = {},
  ) => {
    const { lock, ...data } = extra;
    const { parentId, ...rest } = data;
    return prisma.suggestion.create({
      data: {
        id,
        authorId: ann.id,
        authorName: ann.name,
        action: 'product.edit',
        itemType: 'product',
        itemId: id,
        field: 'name',
        oldValue: 'a',
        newValue: 'b',
        groupId: 'group',
        scopeKeys: [],
        deletesKeys: [],
        status,
        createdAt: longAgo,
        expiresAt: new Date(now.getTime() + 60_000),
        ...rest,
        parents: parentId ? { connect: { id: parentId } } : undefined,
        locks: lock ? { create: [{ key: id }] } : undefined,
      },
    });
  };

  const rows = async () =>
    Object.fromEntries(
      (await prisma.suggestion.findMany()).map((row) => [row.id, row.status]),
    );

  beforeAll(async () => {
    await prepareIntegrationWorker();
    prisma = new PrismaClient();
    await addNamedUsers(prisma, [ann]);
    job = await import('../../scripts/batch-runner/jobs/suggestions-cleanup');
    retention = await import('@/lib/suggestions/retention');
  });

  afterAll(async () => {
    await removeNamedUsers(prisma, [ann]).catch(() => {});
    await prisma.$disconnect();
    await teardownIntegrationWorker();
  });

  beforeEach(async () => {
    await prisma.suggestion.deleteMany();
  });

  it('expires and fails stuck ones without trimming them at once', async () => {
    await add('due', 'WAITING', { expiresAt: minutesAgo(1), lock: true });
    await add('fresh', 'WAITING', { lock: true });
    await add('stuck', 'APPLYING', {
      applyingSince: minutesAgo(10),
      lock: true,
    });
    await add('applying', 'APPLYING', {
      applyingSince: minutesAgo(1),
      lock: true,
    });

    await job.runSuggestionsCleanup(now);

    expect(await rows()).toEqual({
      due: 'EXPIRED',
      fresh: 'WAITING',
      stuck: 'FAILED',
      applying: 'APPLYING',
    });
    const locks = await prisma.suggestionLock.findMany();
    expect(locks.map((l) => l.key).sort()).toEqual(['applying', 'fresh']);
  });

  it('trims by the decision date and never unfinished rows', async () => {
    await add('old-approved', 'APPROVED', { decidedAt: longAgo });
    await add('old-rejected', 'REJECTED', { decidedAt: longAgo });
    // Made long ago, decided recently.
    await add('new-decision', 'APPROVED', { decidedAt: recently });
    await add('old-waiting', 'WAITING', { decidedAt: longAgo });
    await add('old-applying', 'APPLYING', { decidedAt: longAgo });

    const result = await retention.pruneSuggestionHistory({ now });

    expect(result.deleted).toBe(2);
    expect(Object.keys(await rows()).sort()).toEqual([
      'new-decision',
      'old-applying',
      'old-waiting',
    ]);
  });

  it('keeps a parent an unfinished child needs, and unlinks the rest', async () => {
    await add('needed', 'APPROVED', { decidedAt: longAgo });
    await add('child-waiting', 'WAITING', { parentId: 'needed' });
    await add('done', 'APPROVED', { decidedAt: longAgo });
    await add('child-done', 'APPROVED', {
      parentId: 'done',
      decidedAt: recently,
    });

    await retention.pruneSuggestionHistory({ now });

    const left = await prisma.suggestion.findMany({
      orderBy: { id: 'asc' },
      include: { parents: true },
    });
    expect(left.map((row) => [row.id, row.parents.map((p) => p.id)])).toEqual([
      ['child-done', []],
      ['child-waiting', ['needed']],
      ['needed', []],
    ]);
  });

  it('deletes in batches, oldest first, up to the cap', async () => {
    await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        add(`old-${n}`, 'EXPIRED', {
          decidedAt: new Date(Date.UTC(2025, 0, n)),
        }),
      ),
    );

    expect(
      await retention.pruneSuggestionHistory({
        now,
        batchSize: 2,
        maxBatches: 2,
      }),
    ).toEqual({ deleted: 4, batches: 2 });
    expect(Object.keys(await rows())).toEqual(['old-5']);
  });
});
