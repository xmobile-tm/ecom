import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type * as Category from '@/lib/suggestions/handlers/category';
import type * as Engine from '@/lib/suggestions/engine';
import type * as Registry from '@/lib/suggestions/registry';

import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

const RUN = `sc${Date.now()}`;
const revalidator = { revalidate: async () => {} };
const sleep = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe('Category and brand suggestion handlers (integration)', () => {
  let prisma: PrismaClient;
  let engine: typeof Engine;
  let registry: typeof Registry;
  let handlers: typeof Category;

  let ann: { id: string; name: string };
  let bob: { id: string; name: string };
  let boss: { id: string; name: string };

  let top: string;
  let other: string;
  let childA: string;
  let childB: string;
  let childC: string;
  let brandId: string;
  let otherBrandId: string;
  let n = 0;

  const suggest = (
    author: typeof ann,
    action: string,
    itemId: string,
    field: string,
    newValue: unknown,
    groupId?: string,
  ) =>
    engine.suggestChange({
      author,
      action,
      itemType: action.startsWith('brand.') ? 'brand' : 'category',
      itemId,
      field,
      newValue,
      groupId,
    });

  const made = async (...args: Parameters<typeof suggest>) => {
    const outcome = await suggest(...args);
    if (outcome.ok === false) {
      throw new Error(`refused: ${outcome.code} ${outcome.reason ?? ''}`);
    }
    return outcome.suggestion;
  };

  const approve = (id: string) =>
    engine.approveSuggestion(id, boss, { revalidator });
  const category = (id: string) =>
    prisma.category.findUniqueOrThrow({ where: { id } });
  const brand = (id: string) =>
    prisma.brand.findUniqueOrThrow({ where: { id } });
  const statusOf = async (id: string) =>
    (await prisma.suggestion.findUniqueOrThrow({ where: { id } })).status;
  const locksOf = async (id: string) =>
    (await prisma.suggestionLock.findMany({ where: { suggestionId: id } }))
      .map((lock) => lock.key)
      .sort();
  const describeCard = async (id: string) => {
    const row = await prisma.suggestion.findUniqueOrThrow({ where: { id } });
    return registry.getSuggestionHandler(row.action)!.describe(row);
  };
  /** The log is written after the answer: wait, then make sure no more come. */
  const activity = async () => {
    await sleep(400);
    return prisma.adminActivity.findMany({ where: { userId: boss.id } });
  };

  const newCategory = async (
    name: string,
    predecessorId: string | null = null,
    sortOrder = 0,
  ) =>
    (
      await prisma.category.create({
        data: {
          name: JSON.stringify({ en: `${name} ${n}`, ru: `ru ${name}` }),
          slug: `${RUN}-${name}-${n}`,
          predecessorId,
          sortOrder,
        },
      })
    ).id;

  const clearCategories = async () => {
    await prisma.category.updateMany({
      where: { slug: { startsWith: RUN } },
      data: { predecessorId: null, popular: false, deletedAt: new Date() },
    });
  };

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    engine = await import('@/lib/suggestions/engine');
    registry = await import('@/lib/suggestions/registry');
    handlers = await import('@/lib/suggestions/handlers/category');

    const staff = async (name: string, grade: 'ADMIN' | 'FREE') => {
      const user = await prisma.user.create({
        data: {
          email: `${RUN}-${name}@test.local`,
          name,
          password: 'placeholder',
          grade,
        },
      });
      return { id: user.id, name };
    };
    ann = await staff('Ann', 'FREE');
    bob = await staff('Bob', 'FREE');
    boss = await staff('Boss', 'ADMIN');
    await prisma.category.updateMany({ data: { popular: false } });
  }, 180_000);

  beforeEach(async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.adminActivity.deleteMany({ where: { userId: boss.id } });
    await clearCategories();
    n += 1;
    top = await newCategory('Top', null, 0);
    other = await newCategory('Other', null, 1);
    childA = await newCategory('A', top, 0);
    childB = await newCategory('B', top, 1);
    childC = await newCategory('C', top, 2);
    brandId = (
      await prisma.brand.create({ data: { name: `${RUN} Acme ${n}` } })
    ).id;
    otherBrandId = (
      await prisma.brand.create({ data: { name: `${RUN} Zed ${n}` } })
    ).id;
  });

  afterAll(async () => {
    await prisma.suggestion.deleteMany({}).catch(() => {});
    await clearCategories().catch(() => {});
    await prisma.category
      .deleteMany({ where: { slug: { startsWith: RUN } } })
      .catch(() => {});
    await prisma.brand
      .deleteMany({ where: { name: { startsWith: RUN } } })
      .catch(() => {});
    await prisma.$disconnect();
    teardownIntegrationWorker();
  });

  it('logs a declined order, and each new thing declined with its parent', async () => {
    const order = await made(ann, 'category.reorder', top, 'order', [
      childB,
      childA,
      childC,
    ]);
    await engine.rejectSuggestion(order.id, boss);

    const parentId = `new-${randomUUID()}`;
    const parent = await made(ann, 'category.create', parentId, 'create', {
      name: JSON.stringify({ en: `Parent ${n}` }),
      predecessorId: null,
      popular: false,
    });
    await made(ann, 'category.create', `new-${randomUUID()}`, 'create', {
      name: JSON.stringify({ en: `Child ${n}` }),
      predecessorId: parentId,
      popular: false,
    });
    await engine.rejectSuggestion(parent.id, boss);

    const log = await activity();
    expect(log.map((row) => row.action)).toEqual([
      'DECLINE',
      'DECLINE',
      'DECLINE',
    ]);
    const byName = new Map(
      log.map((row) => [(row.meta as { name: string }).name, row]),
    );
    expect(byName.get(`Top ${n}`)).toMatchObject({
      entityId: top,
      meta: { kind: 'REORDER_CHILDREN', suggestedAction: 'UPDATE' },
    });
    expect(byName.get(`Parent ${n}`)).toMatchObject({
      entityId: null,
      meta: { suggestedAction: 'CREATE' },
    });
    expect(byName.get(`Child ${n}`)!.meta).toMatchObject({
      parent: `Parent ${n}`,
      suggestedAction: 'CREATE',
    });
  });

  it('renames one language on approval, keeps the slug and logs once', async () => {
    const before = await category(childA);
    const card = await made(ann, 'category.rename', childA, 'name.ru', 'Новое');
    expect((await category(childA)).name).toBe(before.name);
    expect(card.scopeKeys.sort()).toEqual(
      [`category:${childA}`, `category:${top}`].sort(),
    );
    expect(await describeCard(card.id)).toMatchObject({
      itemName: `A ${n}`,
      lines: [
        {
          label: 'approvalFieldName',
          locale: 'ru',
          from: 'ru A',
          to: 'Новое',
        },
      ],
    });

    expect((await approve(card.id)).ok).toBe(true);
    const after = await category(childA);
    expect(JSON.parse(after.name)).toEqual({ en: `A ${n}`, ru: 'Новое' });
    expect(after.slug).toBe(before.slug);
    const log = await activity();
    expect(log).toHaveLength(1);
    expect(log[0].meta).toMatchObject({
      suggestionId: card.id,
      suggestedBy: 'Ann',
      changes: { name: { from: 'ru A', to: 'Новое' } },
    });
  });

  it('refuses an empty English name and a second Helper, and sees an admin edit', async () => {
    const empty = await suggest(
      ann,
      'category.rename',
      childA,
      'name.en',
      null,
    );
    expect(empty).toMatchObject({ ok: false, reason: 'englishNameRequired' });
    const card = await made(ann, 'category.rename', childA, 'name.en', 'Mine');
    expect(
      await suggest(bob, 'category.rename', childA, 'name.en', 'Yours'),
    ).toMatchObject({ code: 'HELD_BY_OTHER', heldBy: 'Ann' });
    await prisma.category.update({
      where: { id: childA },
      data: { name: JSON.stringify({ en: 'Admin' }) },
    });
    expect(await approve(card.id)).toMatchObject({ code: 'OUTDATED' });
    expect(await statusOf(card.id)).toBe('OUTDATED');
  });

  it('moves a category on approval, logging once', async () => {
    const card = await made(ann, 'category.move', childA, 'parentId', other);
    expect(card.scopeKeys.sort()).toEqual(
      [`category:${childA}`, `category:${top}`, `category:${other}`].sort(),
    );
    expect((await category(childA)).predecessorId).toBe(top);
    expect((await describeCard(card.id)).lines[0]).toEqual({
      label: 'approvalFieldParentCategory',
      from: `Top ${n}`,
      to: `Other ${n}`,
    });
    expect((await approve(card.id)).ok).toBe(true);
    expect((await category(childA)).predecessorId).toBe(other);
    expect(await activity()).toHaveLength(1);
  });

  it('refuses a cycle or a missing parent, also when it appears later', async () => {
    expect(
      await suggest(ann, 'category.move', top, 'parentId', childA),
    ).toMatchObject({ ok: false, code: 'REFUSED' });
    expect(
      await suggest(ann, 'category.move', top, 'parentId', 'nope'),
    ).toMatchObject({ reason: 'Parent category not found' });

    const card = await made(ann, 'category.move', top, 'parentId', other);
    await prisma.category.update({
      where: { id: other },
      data: { predecessorId: childA },
    });
    expect(await approve(card.id)).toMatchObject({ code: 'APPLY_REFUSED' });
    expect(await statusOf(card.id)).toBe('WAITING');
    expect((await category(top)).predecessorId).toBeNull();
  });

  it('marks popular within the limit of 7, at suggest and approval', async () => {
    expect(
      await suggest(ann, 'category.popular', childA, 'popular', true),
    ).toMatchObject({ reason: 'Popular applies only to top-level categories' });
    const card = await made(ann, 'category.popular', top, 'popular', true);
    const filled = [];
    for (let i = 0; i < 7; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      filled.push(await newCategory(`Pop${i}`));
    }
    await prisma.category.updateMany({
      where: { id: { in: filled } },
      data: { popular: true },
    });
    expect(await approve(card.id)).toMatchObject({
      code: 'APPLY_REFUSED',
      reason: 'POPULAR_ROOT_LIMIT',
    });
    expect(
      await suggest(bob, 'category.popular', other, 'popular', true),
    ).toMatchObject({ reason: 'POPULAR_ROOT_LIMIT' });

    await prisma.category.update({
      where: { id: filled[0] },
      data: { popular: false },
    });
    expect((await approve(card.id)).ok).toBe(true);
    expect((await category(top)).popular).toBe(true);
    expect(await activity()).toHaveLength(1);
  });

  it('moves to the top and marks popular from one save', async () => {
    const move = await made(ann, 'category.move', childA, 'parentId', null);
    const popular = await made(
      ann,
      'category.popular',
      childA,
      'popular',
      true,
      move.groupId,
    );
    expect(await approve(popular.id)).toMatchObject({ code: 'APPLY_REFUSED' });
    expect((await approve(move.id)).ok).toBe(true);
    expect((await approve(popular.id)).ok).toBe(true);
    expect(await category(childA)).toMatchObject({
      predecessorId: null,
      popular: true,
    });
  });

  it('composes one-step moves into one order and applies it, logging once', async () => {
    const step = async (id: string, direction: 'up' | 'down') => {
      const result = await handlers.categoryOrderStep(id, direction, ann.id);
      if (result.ok === false) throw new Error(result.message);
      return result;
    };
    const first = await step(childC, 'up');
    expect(first.order).toEqual([childA, childC, childB]);
    await made(ann, 'category.reorder', top, 'order', first.order);
    const second = await step(childC, 'up');
    expect(second.order).toEqual([childC, childA, childB]);
    const card = await made(
      ann,
      'category.reorder',
      top,
      'order',
      second.order,
    );
    expect(await locksOf(card.id)).toEqual([`category-order:${top}`]);
    expect(
      await suggest(bob, 'category.reorder', top, 'order', first.order),
    ).toMatchObject({ code: 'HELD_BY_OTHER', heldBy: 'Ann' });
    expect((await describeCard(card.id)).lines[0]).toEqual({
      label: 'approvalFieldOrder',
      from: `1. A ${n}\n2. B ${n}\n3. C ${n}`,
      to: `1. C ${n}\n2. A ${n}\n3. B ${n}`,
    });

    expect((await approve(card.id)).ok).toBe(true);
    const rows = await prisma.category.findMany({
      where: { predecessorId: top },
      orderBy: { sortOrder: 'asc' },
    });
    expect(rows.map((row) => row.id)).toEqual([childC, childA, childB]);
    expect(await activity()).toHaveLength(1);
  });

  it('outdates an order whose children changed, and orders the top level', async () => {
    const card = await made(ann, 'category.reorder', top, 'order', [
      childB,
      childA,
      childC,
    ]);
    await newCategory('D', top, 3);
    expect(await approve(card.id)).toMatchObject({ code: 'OUTDATED' });

    const roots = (
      await prisma.category.findMany({
        where: { predecessorId: null, deletedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      })
    ).map((row) => row.id);
    expect(
      await suggest(ann, 'category.reorder', 'root', 'order', [top]),
    ).toMatchObject({ reason: 'categoryOrderStale' });
    const rootCard = await made(
      ann,
      'category.reorder',
      'root',
      'order',
      [...roots].reverse(),
    );
    expect((await approve(rootCard.id)).ok).toBe(true);
  });

  it('renames a brand on approval, logging once', async () => {
    const name = `${RUN} Fresh ${n}`;
    const card = await made(ann, 'brand.rename', brandId, 'name', name);
    expect(card.scopeKeys).toEqual([`brand:${brandId}`]);
    expect((await brand(brandId)).name).toBe(`${RUN} Acme ${n}`);
    expect((await approve(card.id)).ok).toBe(true);
    expect((await brand(brandId)).name).toBe(name);
    const log = await activity();
    expect(log).toHaveLength(1);
    expect(log[0].meta).toMatchObject({ suggestedBy: 'Ann' });
  });

  it('holds a waiting brand name against everyone, and checks it is free', async () => {
    const name = `${RUN} Same ${n}`;
    const card = await made(ann, 'brand.rename', brandId, 'name', name);
    expect(
      await suggest(
        bob,
        'brand.rename',
        otherBrandId,
        'name',
        `  ${name.toUpperCase()} `,
      ),
    ).toMatchObject({ code: 'HELD_BY_OTHER', heldBy: 'Ann' });
    // Not even the author's own other brand takes it over.
    expect(
      await suggest(ann, 'brand.rename', otherBrandId, 'name', name),
    ).toMatchObject({ code: 'HELD_BY_OTHER' });
    expect(await statusOf(card.id)).toBe('WAITING');
    expect(
      await suggest(
        ann,
        'brand.rename',
        otherBrandId,
        'name',
        `${RUN} Acme ${n}`,
      ),
    ).toMatchObject({ reason: 'Brand already exists' });

    await prisma.brand.create({ data: { name } });
    expect(await approve(card.id)).toMatchObject({
      code: 'APPLY_REFUSED',
      reason: 'Brand already exists',
    });
  });
});
