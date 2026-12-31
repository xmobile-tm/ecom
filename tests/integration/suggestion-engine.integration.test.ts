import { PrismaClient } from '@prisma/client';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import type * as Engine from '@/lib/suggestions/engine';
import type { SuggestionHandler } from '@/lib/suggestions/types';

import { addNamedUsers, removeNamedUsers } from './shared/named-users';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

const ann = { id: 'helper-ann', name: 'Ann' };
const bob = { id: 'helper-bob', name: 'Bob' };
const boss = { id: 'admin-boss', name: 'Boss' };
const chief = { id: 'admin-chief', name: 'Chief' };
const crowd = Array.from({ length: 8 }, (_, i) => ({
  id: `h${i}`,
  name: `H${i}`,
}));
const people = [ann, bob, boss, chief, ...crowd];
const revalidator = { revalidate: async () => {} };

describe('Suggestion engine (integration)', () => {
  let prisma: PrismaClient;
  let engine: typeof Engine;

  // The fake shop: "type:id:field" -> live value.
  const live = new Map<string, number | string | null>();
  let applied: { key: string; value: unknown; parentResultId: string | null }[];
  let refuseAtApply: string | null;
  let invalid: string | null;
  let throwAtApply: boolean;

  const keyOf = (t: { itemType: string; itemId: string; field: string }) =>
    `${t.itemType}:${t.itemId}:${t.field}`;

  const fake: SuggestionHandler = {
    action: 'fake.set',
    readLive: async (target) => live.get(keyOf(target)),
    keys: async (target, newValue) => ({
      lockKeys:
        target.field === 'name'
          ? [keyOf(target), `name:${String(newValue)}`]
          : [keyOf(target)],
      scopeKeys: [
        `${target.itemType}:${target.itemId}`,
        `category:of-${target.itemId}`,
      ],
      deletesKeys:
        target.field === 'delete'
          ? [`${target.itemType}:${target.itemId}`]
          : undefined,
    }),
    validate: async () => invalid,
    needsConfirm: (_old, wanted) => wanted === 1,
    apply: async (target, value, context) => {
      // Long enough for a second approval to arrive while this one runs.
      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });
      if (refuseAtApply) return { ok: false, reason: refuseAtApply };
      if (throwAtApply) throw new Error('disk full');
      // Postgres cannot store a NUL, so recording this failure throws too.
      if (target.itemId === 'poison') throw new Error('bad\u0000byte');
      applied.push({
        key: keyOf(target),
        value,
        parentResultId: context.parentResultId,
      });
      live.set(keyOf(target), value as number);
      return { ok: true, resultId: `made-${target.itemId}` };
    },
    describe: async (row) => ({ itemName: row.itemId, lines: [] }),
  };

  const set = (itemId: string, field = 'price', value: number | null = 700) => {
    live.set(`product:${itemId}:${field}`, value);
  };

  const suggest = (
    author: typeof ann,
    itemId: string,
    newValue: unknown = 650,
    extra: Partial<Engine.SuggestInput> = {},
  ) =>
    engine.suggestChange({
      author,
      action: 'fake.set',
      itemType: 'product',
      itemId,
      field: 'price',
      newValue,
      ...extra,
    });

  const created = async (...args: Parameters<typeof suggest>) => {
    const outcome = await suggest(...args);
    if (outcome.ok === false)
      throw new Error(`suggest refused: ${outcome.code}`);
    return outcome.suggestion;
  };

  const approve = (id: string, decider = boss, confirmed = false) =>
    engine.approveSuggestion(id, decider, { revalidator, confirmed });

  const row = (id: string) =>
    prisma.suggestion.findUniqueOrThrow({
      where: { id },
      include: { locks: true },
    });

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    await addNamedUsers(prisma, people);
    engine = await import('@/lib/suggestions/engine');
    const registry = await import('@/lib/suggestions/registry');
    registry.registerSuggestionHandler(fake);
  }, 180_000);

  beforeEach(async () => {
    await prisma.suggestion.deleteMany({});
    live.clear();
    applied = [];
    refuseAtApply = null;
    invalid = null;
    throwAtApply = false;
  });

  afterAll(async () => {
    await prisma.suggestion.deleteMany({}).catch(() => {});
    await removeNamedUsers(prisma, people).catch(() => {});
    await prisma.$disconnect();
    teardownIntegrationWorker();
  });

  it('stores who, old and new value, and locks the field', async () => {
    set('p1');
    const suggestion = await created(ann, 'p1');

    const stored = await row(suggestion.id);
    expect(stored).toMatchObject({
      authorId: ann.id,
      authorName: 'Ann',
      oldValue: 700,
      newValue: 650,
      status: 'WAITING',
      scopeKeys: ['product:p1', 'category:of-p1'],
    });
    expect(stored.locks.map((lock) => lock.key)).toEqual(['product:p1:price']);
    const days = (stored.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(14);
    expect(applied).toEqual([]);
  });

  it('refuses nothing-to-suggest, a missing item and an invalid value', async () => {
    set('p1');
    expect(await suggest(ann, 'p1', 700)).toMatchObject({
      code: 'NOTHING_TO_SUGGEST',
    });
    expect(await suggest(ann, 'gone')).toMatchObject({
      code: 'ITEM_NOT_FOUND',
    });
    invalid = 'name taken';
    expect(await suggest(ann, 'p1')).toMatchObject({
      code: 'REFUSED',
      reason: 'name taken',
    });
    expect(await prisma.suggestion.count()).toBe(0);
  });

  it('replaces the same Helper and refuses another by name', async () => {
    set('p1');
    set('p1', 'stock');
    const first = await created(ann, 'p1');
    const again = await suggest(ann, 'p1');
    expect(again).toMatchObject({ ok: true, unchanged: true });
    expect(await suggest(bob, 'p1', 600)).toMatchObject({
      code: 'HELD_BY_OTHER',
      heldBy: 'Ann',
    });
    // Another field of the same thing is free.
    expect(await suggest(bob, 'p1', 600, { field: 'stock' })).toMatchObject({
      ok: true,
    });

    const second = await created(ann, 'p1', 640);
    expect((await row(first.id)).status).toBe('REPLACED');
    expect((await row(first.id)).locks).toEqual([]);
    expect(second.groupId).toBe(first.groupId);
    expect(await approve(first.id)).toMatchObject({ code: 'NOT_WAITING' });
  });

  it('gives a field to only one of many simultaneous Helpers', async () => {
    set('p1');
    const outcomes = await Promise.all(
      crowd.map((author, i) => suggest(author, 'p1', 600 + i)),
    );

    expect(outcomes.filter((o) => o.ok)).toHaveLength(1);
    expect(
      outcomes.filter((o) => o.ok === false && o.code === 'HELD_BY_OTHER'),
    ).toHaveLength(7);
    expect(await prisma.suggestionLock.count()).toBe(1);
  });

  it('has the database itself refuse a second lock on a field', async () => {
    set('p1');
    set('p2');
    await created(ann, 'p1');
    const other = await created(bob, 'p2');

    await expect(
      prisma.suggestionLock.create({
        data: { key: 'product:p1:price', suggestionId: other.id },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('applies once under a double tap and two admins', async () => {
    set('p1');
    const { id } = await created(ann, 'p1');

    const outcomes = await Promise.all([
      approve(id),
      approve(id),
      approve(id, chief),
    ]);

    expect(outcomes.filter((o) => o.ok)).toHaveLength(1);
    expect(applied).toHaveLength(1);
    const stored = await row(id);
    expect(stored.status).toBe('APPROVED');
    expect(stored.locks).toEqual([]);
    expect(stored.decidedAt).not.toBeNull();
    expect(await engine.rejectSuggestion(id, boss)).toMatchObject({
      code: 'NOT_WAITING',
    });
  });

  it('marks a changed live value outdated and an equal one done', async () => {
    set('p1');
    set('p2');
    const stale = await created(ann, 'p1');
    const done = await created(ann, 'p2');
    set('p1', 'price', 680);
    set('p2', 'price', 650);

    expect(await approve(stale.id)).toMatchObject({ code: 'OUTDATED' });
    expect(await approve(done.id)).toMatchObject({ code: 'ALREADY_DONE' });
    expect(await row(stale.id)).toMatchObject({
      status: 'OUTDATED',
      oldValue: 700,
      newValue: 650,
      liveValue: 680,
      locks: [],
    });
    expect((await row(done.id)).status).toBe('ALREADY_DONE');
    expect(applied).toEqual([]);

    expect(await engine.dismissSuggestion(stale.id)).toMatchObject({
      ok: true,
    });
    expect((await row(stale.id)).dismissedAt).not.toBeNull();
    expect(await engine.dismissSuggestion(done.id)).toMatchObject({
      code: 'NOT_WAITING',
    });
  });

  it('refreshes waiting rows without applying them', async () => {
    set('p1');
    set('p2');
    set('p3');
    const changed = await created(ann, 'p1');
    const gone = await created(ann, 'p2');
    const same = await created(ann, 'p3');
    set('p1', 'price', 680);
    live.delete('product:p2:price');

    await engine.refreshSuggestions();

    expect((await row(changed.id)).status).toBe('OUTDATED');
    expect((await row(gone.id)).status).toBe('OUTDATED');
    expect((await row(same.id)).status).toBe('WAITING');
  });

  it('asks to confirm a big price jump', async () => {
    set('p1');
    const { id } = await created(ann, 'p1', 1);

    expect(await approve(id)).toMatchObject({ code: 'CONFIRM_REQUIRED' });
    expect((await row(id)).status).toBe('WAITING');
    expect(await approve(id, boss, true)).toMatchObject({ ok: true });
  });

  it('keeps the error of a failed check off the card', async () => {
    set('p1');
    const { id } = await created(ann, 'p1');
    const spy = vi
      .spyOn(fake, 'readLive')
      .mockRejectedValueOnce(new Error('connection lost at 10.0.0.1'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});

    expect(await approve(id)).toMatchObject({
      code: 'APPLY_REFUSED',
      reason: 'approvalCheckFailed',
    });
    expect((await row(id)).failureReason).toBe('approvalCheckFailed');
    spy.mockRestore();
  });

  it('keeps a refused apply waiting with the reason', async () => {
    set('p1');
    const { id } = await created(ann, 'p1');
    refuseAtApply = 'price is used';

    expect(await approve(id)).toMatchObject({
      code: 'APPLY_REFUSED',
      reason: 'price is used',
    });
    const stored = await row(id);
    expect(stored).toMatchObject({
      status: 'WAITING',
      failureReason: 'price is used',
    });
    expect(stored.locks).toHaveLength(1);

    refuseAtApply = null;
    invalid = 'limit reached';
    expect(await approve(id)).toMatchObject({
      code: 'APPLY_REFUSED',
      reason: 'limit reached',
    });
    invalid = null;
    expect(await approve(id)).toMatchObject({ ok: true });
    expect((await row(id)).failureReason).toBeNull();
  });

  it('marks a half-done apply failed and never retries it', async () => {
    set('p1');
    const { id } = await created(ann, 'p1');
    throwAtApply = true;

    expect(await approve(id)).toMatchObject({ code: 'FAILED' });
    expect(await row(id)).toMatchObject({
      status: 'FAILED',
      failureReason: 'disk full',
      locks: [],
    });
    throwAtApply = false;
    expect(await approve(id)).toMatchObject({ code: 'NOT_WAITING' });
    expect(applied).toEqual([]);
  });

  it('shows an approval that died mid-apply as failed', async () => {
    set('p1');
    const { id } = await created(ann, 'p1');
    await prisma.suggestion.update({
      where: { id },
      data: { status: 'APPLYING', applyingSince: new Date() },
    });

    // Still running: left alone, and the Helper cannot replace it.
    await engine.refreshSuggestions();
    expect((await row(id)).status).toBe('APPLYING');
    expect(await suggest(ann, 'p1', 640)).toMatchObject({
      code: 'BEING_APPLIED',
    });

    await prisma.suggestion.update({
      where: { id },
      data: { applyingSince: new Date(Date.now() - 3_600_000) },
    });
    await engine.refreshSuggestions();
    expect(await row(id)).toMatchObject({ status: 'FAILED', locks: [] });
    expect(applied).toEqual([]);
  });

  it('expires after 14 days, at approval and when the field is wanted', async () => {
    set('p1');
    set('p2');
    const first = await created(ann, 'p1');
    const second = await created(ann, 'p2');
    await prisma.suggestion.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    expect(await approve(first.id)).toMatchObject({ code: 'EXPIRED' });
    expect(await suggest(bob, 'p2')).toMatchObject({ ok: true });
    expect((await row(second.id)).status).toBe('EXPIRED');
    expect(applied).toEqual([]);
  });

  it('approves a parent first and rejects children with it', async () => {
    set('new-cat', 'price', null);
    set('new-product', 'price', null);
    set('new-price', 'price', null);
    const parent = await created(ann, 'new-cat');
    const child = await created(ann, 'new-product', 650, {
      parentId: parent.id,
    });
    const grandchild = await created(ann, 'new-price', 650, {
      parentId: child.id,
    });
    expect(child.groupId).toBe(parent.groupId);
    expect(await engine.countWaitingChildren(parent.id)).toBe(2);
    expect(await approve(child.id)).toMatchObject({
      code: 'PARENT_NOT_APPROVED',
    });

    // Correcting the parent keeps the children attached to it.
    const corrected = await engine.correctSuggestion(parent.id, ann, 660);
    if (corrected.ok === false) throw new Error(corrected.code);
    expect(
      await prisma.suggestion.findUniqueOrThrow({
        where: { id: child.id },
        select: { parents: { select: { id: true } } },
      }),
    ).toEqual({ parents: [{ id: corrected.suggestion.id }] });

    await engine.rejectSuggestion(corrected.suggestion.id, boss, 'Not needed');
    for (const id of [corrected.suggestion.id, child.id, grandchild.id]) {
      // eslint-disable-next-line no-await-in-loop
      expect(await row(id)).toMatchObject({
        status: 'REJECTED',
        reason: 'Not needed',
        locks: [],
      });
    }
  });

  it('hands the parent result to a child, in bulk and out of order', async () => {
    set('new-cat', 'price', null);
    set('new-product', 'price', null);
    const parent = await created(ann, 'new-cat');
    const child = await created(ann, 'new-product', 650, {
      parentId: parent.id,
    });

    const results = await engine.approveSuggestions(
      [child.id, parent.id],
      boss,
      { revalidator },
    );

    expect(results).toMatchObject([
      { id: parent.id, outcome: { ok: true } },
      { id: child.id, outcome: { ok: true } },
    ]);
    expect(applied[1].parentResultId).toBe('made-new-cat');
  });

  it('lets only the author withdraw or correct', async () => {
    set('p1', 'name', 1);
    const first = await created(ann, 'p1', 'Red', { field: 'name' });

    expect(await engine.withdrawSuggestion(first.id, bob.id)).toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(
      await engine.correctSuggestion(first.id, bob, 'Green'),
    ).toMatchObject({ code: 'NOT_FOUND' });

    // The corrected name has other lock keys; the old row must still go.
    const corrected = await engine.correctSuggestion(first.id, ann, 'Blue');
    if (corrected.ok === false) throw new Error(corrected.code);
    expect((await row(first.id)).status).toBe('REPLACED');
    expect(
      await prisma.suggestion.count({ where: { status: 'WAITING' } }),
    ).toBe(1);

    await engine.withdrawSuggestion(corrected.suggestion.id, ann.id);
    expect(await row(corrected.suggestion.id)).toMatchObject({
      status: 'WITHDRAWN',
      locks: [],
    });
    expect(await suggest(bob, 'p1', 'Blue', { field: 'name' })).toMatchObject({
      ok: true,
    });
  });

  it('keeps deletions and changes inside them apart', async () => {
    set('p1');
    set('p1', 'delete', null);
    const edit = await created(ann, 'p1');
    const remove = () => suggest(bob, 'p1', 1000, { field: 'delete' });

    expect(await remove()).toMatchObject({
      code: 'INSIDE_WAITING',
      heldBy: 'Ann',
    });
    await engine.withdrawSuggestion(edit.id, ann.id);
    const deletion = await remove();
    if (deletion.ok === false) throw new Error(deletion.code);
    expect(await suggest(ann, 'p1')).toMatchObject({
      code: 'DELETE_WAITING',
      heldBy: 'Bob',
    });

    // Never in bulk.
    expect(
      await engine.approveSuggestions([deletion.suggestion.id], boss, {
        revalidator,
      }),
    ).toMatchObject([{ outcome: { code: 'ONE_BY_ONE' } }]);
    expect(applied).toEqual([]);
  });

  it('limits bulk to 20 and leaves big jumps out of it', async () => {
    set('p1');
    set('p2');
    const jump = await created(ann, 'p1', 1);
    const plain = await created(ann, 'p2');
    const many = Array.from({ length: 21 }, (_, i) => `id-${i}`);

    expect(await engine.approveSuggestions(many, boss, { revalidator })).toBe(
      'TOO_MANY_AT_ONCE',
    );
    expect(await engine.rejectSuggestions(many, boss)).toBe('TOO_MANY_AT_ONCE');
    await engine.approveSuggestions([jump.id, plain.id], boss, { revalidator });
    expect((await row(jump.id)).status).toBe('WAITING');
    expect((await row(plain.id)).status).toBe('APPROVED');

    await engine.rejectSuggestions([jump.id], boss, '  ');
    expect(await row(jump.id)).toMatchObject({
      status: 'REJECTED',
      reason: null,
    });
  });

  it('keeps the other bulk results when one approval blows up', async () => {
    set('poison');
    set('p2');
    const bad = await created(ann, 'poison');
    const good = await created(ann, 'p2');

    const results = await engine.approveSuggestions([bad.id, good.id], boss, {
      revalidator,
    });

    expect(results).toMatchObject([
      { id: bad.id, outcome: { ok: false, code: 'ERROR' } },
      { id: good.id, outcome: { ok: true } },
    ]);
    expect(applied).toHaveLength(1);
    // Left claimed, for the stuck check: never applied a second time.
    expect((await row(bad.id)).status).toBe('APPLYING');
  });

  const family = async () => {
    set('p1');
    set('p2');
    set('p3');
    const parent = await created(ann, 'p1');
    const child = await created(ann, 'p2', 650, { parentId: parent.id });
    const grandchild = await created(ann, 'p3', 650, { parentId: child.id });
    return { parent, child, grandchild };
  };

  it('asks before bulk rejecting a parent with waiting children', async () => {
    const { parent, child, grandchild } = await family();

    // A selected grandchild does not cover the child between them.
    expect(
      await engine.rejectSuggestions([parent.id, grandchild.id], boss),
    ).toMatchObject([
      { id: grandchild.id, outcome: { ok: true } },
      {
        id: parent.id,
        outcome: { code: 'HAS_WAITING_CHILDREN', waitingChildren: 1 },
      },
    ]);
    expect((await row(parent.id)).status).toBe('WAITING');

    expect(
      await engine.rejectSuggestions([parent.id], boss, undefined, {
        withChildren: true,
      }),
    ).toMatchObject([{ outcome: { ok: true } }]);
    expect((await row(child.id)).status).toBe('REJECTED');
  });

  it('bulk rejects a whole selected family without being asked', async () => {
    const { parent, child, grandchild } = await family();

    const results = await engine.rejectSuggestions(
      [parent.id, child.id, grandchild.id],
      boss,
    );

    expect(results).toMatchObject([
      { id: grandchild.id, outcome: { ok: true } },
      { id: child.id, outcome: { ok: true } },
      { id: parent.id, outcome: { ok: true } },
    ]);
  });

  it('does not reject a row that has expired or got stuck', async () => {
    set('p1');
    set('p2');
    const old = await created(ann, 'p1');
    const stuck = await created(ann, 'p2');
    await prisma.suggestion.update({
      where: { id: old.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await prisma.suggestion.update({
      where: { id: stuck.id },
      data: {
        status: 'APPLYING',
        applyingSince: new Date(Date.now() - engine.STUCK_APPLY_MS - 1000),
      },
    });

    expect(await engine.rejectSuggestion(old.id, boss)).toMatchObject({
      code: 'NOT_WAITING',
      suggestion: { status: 'EXPIRED' },
    });
    expect(await engine.rejectSuggestion(stuck.id, boss)).toMatchObject({
      code: 'NOT_WAITING',
      suggestion: { status: 'FAILED' },
    });
  });

  it('allows 300 waiting per Helper', async () => {
    await prisma.suggestion.createMany({
      data: Array.from({ length: 300 }, (_, i) => ({
        authorId: ann.id,
        authorName: ann.name,
        action: 'fake.set',
        itemType: 'product',
        itemId: `seed-${i}`,
        field: 'price',
        oldValue: 1,
        newValue: 2,
        groupId: 'seed',
        expiresAt: new Date(Date.now() + 86_400_000),
      })),
    });
    set('p1');

    expect(await suggest(ann, 'p1')).toMatchObject({
      code: 'TOO_MANY_WAITING',
    });
    expect(await suggest(bob, 'p1')).toMatchObject({ ok: true });
  });
});
