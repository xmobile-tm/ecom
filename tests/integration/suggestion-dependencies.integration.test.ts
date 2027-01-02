import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type * as Engine from '@/lib/suggestions/engine';
import type * as Placeholders from '@/lib/suggestions/placeholders';
import type { Json, SuggestionHandler } from '@/lib/suggestions/types';

import { addNamedUsers, removeNamedUsers } from './shared/named-users';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

const ann = { id: 'helper-ann', name: 'Ann' };
const bob = { id: 'helper-bob', name: 'Bob' };
const boss = { id: 'admin-boss', name: 'Boss' };
const revalidator = { revalidate: async () => {} };

type Fields = { name?: string; parentId?: string; categoryId?: string };

describe('Suggestions that depend on new things (integration)', () => {
  let prisma: PrismaClient;
  let engine: typeof Engine;
  let ph: typeof Placeholders;

  // The fake shop: "type:id:field" -> live value.
  const live = new Map<string, Json>();
  let read: string[];
  let made: number;

  const keyOf = (t: { itemType: string; itemId: string; field: string }) =>
    `${t.itemType}:${t.itemId}:${t.field}`;

  const scopes = (
    target: { itemType: string; itemId: string },
    value: Json,
  ): string[] => {
    const fields = (value ?? {}) as Fields;
    const above = fields.parentId ?? fields.categoryId;
    return [
      `${target.itemType}:${target.itemId}`,
      ...(above ? [`category:${above}`] : []),
    ];
  };

  const set: SuggestionHandler = {
    action: 'dep.set',
    readLive: async (target) => {
      read.push(target.itemId);
      return live.get(keyOf(target));
    },
    keys: async (target, value) => ({
      lockKeys: [keyOf(target)],
      scopeKeys: scopes(target, value),
      deletesKeys:
        target.field === 'delete'
          ? [`${target.itemType}:${target.itemId}`]
          : undefined,
    }),
    validate: async () => null,
    apply: async (target, value) => {
      live.set(keyOf(target), value);
      return { ok: true };
    },
    describe: async (row) => ({ itemName: row.itemId, lines: [] }),
  };

  const create: SuggestionHandler = {
    ...set,
    action: 'dep.create',
    keys: async (target, value) => {
      const name = `name:${target.itemType}:${(value as Fields).name}`;
      return {
        lockKeys: [keyOf(target), name],
        nameKeys: [name],
        scopeKeys: scopes(target, value),
      };
    },
    apply: async (target, value) => {
      made += 1;
      const id = `real-${made}`;
      live.set(`${target.itemType}:${id}:name`, (value as Fields).name!);
      return { ok: true, resultId: id };
    },
  };

  // What a later task registers for pictures of a thing not made yet.
  const images: SuggestionHandler = {
    ...set,
    action: 'dep.images',
    readLive: async (target) => {
      read.push(target.itemId);
      return [];
    },
  };

  type Change = Parameters<typeof Engine.suggestChange>[0];

  const newThing = (
    itemType: string,
    itemId: string,
    fields: Fields,
    author = ann,
  ): Change => ({
    author,
    action: 'dep.create',
    itemType,
    itemId,
    field: 'create',
    newValue: fields,
  });

  const change = (
    itemType: string,
    itemId: string,
    field: string,
    newValue: unknown,
    author = ann,
  ): Change => ({
    author,
    action: 'dep.set',
    itemType,
    itemId,
    field,
    newValue,
  });

  const saved = async (input: Change) => {
    const outcome = await engine.suggestChange(input);
    if (outcome.ok === false) throw new Error(`refused: ${outcome.code}`);
    return outcome.suggestion;
  };

  const row = async (id: string) => {
    const found = await prisma.suggestion.findUniqueOrThrow({
      where: { id },
      include: { locks: true, parents: true },
    });
    return {
      ...found,
      parentIds: found.parents.map((p) => p.id).sort(),
      lockKeys: found.locks.map((l) => l.key).sort(),
    };
  };

  const approve = (id: string) =>
    engine.approveSuggestion(id, boss, { revalidator });

  /** A new category, a product in it and a price naming both. */
  const family = async () => {
    const ids = {
      category: ph.newPlaceholderId(),
      product: ph.newPlaceholderId(),
      price: ph.newPlaceholderId(),
    };
    const category = await saved(
      newThing('category', ids.category, { name: 'Phones' }),
    );
    const product = await saved(
      newThing('product', ids.product, {
        name: 'Nokia',
        categoryId: ids.category,
      }),
    );
    const price = await saved(
      change('product', ids.product, 'price', `[${ids.category}]`),
    );
    return { ids, category, product, price };
  };

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    await addNamedUsers(prisma, [ann, bob, boss]);
    engine = await import('@/lib/suggestions/engine');
    ph = await import('@/lib/suggestions/placeholders');
    const registry = await import('@/lib/suggestions/registry');
    [set, create, images].forEach(registry.registerSuggestionHandler);
  }, 180_000);

  beforeEach(async () => {
    await prisma.suggestion.deleteMany({});
    live.clear();
    read = [];
    made = 0;
  });

  afterAll(async () => {
    await prisma.suggestion.deleteMany({}).catch(() => {});
    await removeNamedUsers(prisma, [ann, bob, boss]).catch(() => {});
    await prisma.$disconnect();
    teardownIntegrationWorker();
  });

  it('finds and replaces placeholders anywhere in a value', () => {
    const a = ph.newPlaceholderId();
    const b = ph.newPlaceholderId();
    const value = { list: [`[${a}]`, { [b]: `x/${a}/y` }], other: 'new-year' };

    expect(ph.isPlaceholder(a)).toBe(true);
    expect(ph.isPlaceholder(`[${a}]`)).toBe(false);
    expect(ph.findPlaceholders(value)).toEqual([a, b]);
    expect(ph.replacePlaceholders(value, new Map([[a, 'A']]))).toEqual({
      list: ['[A]', { [b]: 'x/A/y' }],
      other: 'new-year',
    });
  });

  it('links a change to every new thing it names, in one group', async () => {
    const category = ph.newPlaceholderId();
    const brand = ph.newPlaceholderId();
    const product = ph.newPlaceholderId();
    const first = await saved(newThing('category', category, { name: 'A' }));
    const second = await saved(newThing('brand', brand, { name: 'B' }));
    expect(second.groupId).not.toBe(first.groupId);

    const both = await saved(
      newThing('product', product, {
        name: `${brand} phone`,
        categoryId: category,
      }),
    );

    expect((await row(both.id)).parentIds).toEqual(
      [first.id, second.id].sort(),
    );
    expect((await row(first.id)).parentIds).toEqual([]);
    // "A" is the parent: the migration copied the old links that way round.
    const links = await prisma.$queryRaw<{ A: string }[]>`
      SELECT "A" FROM "_SuggestionDependency" WHERE "B" = ${both.id}`;
    expect(links.map((link) => link.A).sort()).toEqual(
      [first.id, second.id].sort(),
    );
    const groups = await prisma.suggestion.findMany({
      select: { groupId: true },
      distinct: ['groupId'],
    });
    expect(groups).toHaveLength(1);
    expect(both.oldValue).toBeNull();
    expect(both.scopeKeys).toEqual(
      expect.arrayContaining([`brand:${brand}`, `category:${category}`]),
    );
    // A thing not made yet is never read.
    expect(read).toEqual([]);
    expect((await ph.waitingCreation(category, ann.id))?.id).toBe(first.id);
    expect(await ph.waitingCreation(category, bob.id)).toBeNull();
  });

  it('refuses a new thing that is not the author’s or not waiting', async () => {
    const category = ph.newPlaceholderId();
    const parent = await saved(newThing('category', category, { name: 'A' }));
    live.set('product:p1:category', 'old');
    const move = (author = ann) =>
      engine.suggestChange(
        change('product', 'p1', 'category', category, author),
      );

    expect(await move(bob)).toMatchObject({ code: 'PARENT_NOT_WAITING' });
    await engine.withdrawSuggestion(parent.id, ann.id);
    expect(await move()).toMatchObject({ code: 'PARENT_NOT_WAITING' });
    expect(
      await engine.suggestChange(
        change('product', ph.newPlaceholderId(), 'price', 1),
      ),
    ).toMatchObject({ code: 'PARENT_NOT_WAITING' });
  });

  it('links the changes of one Save to each other', async () => {
    const category = ph.newPlaceholderId();
    const product = ph.newPlaceholderId();

    const outcome = await engine.suggestChanges([
      newThing('category', category, { name: 'A' }),
      newThing('product', product, { name: 'B', categoryId: category }),
      change('product', product, 'price', 5),
    ]);
    if (outcome.ok === false) throw new Error(outcome.code);

    const [first, second, third] = outcome.suggestions;
    expect((await row(second.id)).parentIds).toEqual([first.id]);
    expect((await row(third.id)).parentIds).toEqual([second.id]);
    expect(new Set(outcome.suggestions.map((s) => s.groupId)).size).toBe(1);
    expect(third.scopeKeys).toContain(`category:${category}`);
  });

  it('keeps a Save together when it joins an older group', async () => {
    const category = ph.newPlaceholderId();
    const parent = await saved(newThing('category', category, { name: 'A' }));
    live.set('product:p1:name', 'x');
    live.set('product:p2:name', 'x');
    live.set('product:p1:category', 'old');

    const outcome = await engine.suggestChanges([
      change('product', 'p1', 'name', 'y'),
      change('product', 'p1', 'category', category),
      change('product', 'p2', 'name', 'y'),
    ]);
    if (outcome.ok === false) throw new Error(outcome.code);

    expect(outcome.suggestions.map((s) => s.groupId)).toEqual(
      Array(3).fill(parent.groupId),
    );
  });

  it('puts real ids into the children as creations are approved', async () => {
    const { ids, category, product, price } = await family();
    expect((await row(price.id)).parentIds).toEqual(
      [category.id, product.id].sort(),
    );
    expect(await approve(price.id)).toMatchObject({
      code: 'PARENT_NOT_APPROVED',
    });
    await engine.refreshSuggestions();
    expect((await row(price.id)).status).toBe('WAITING');

    expect(await approve(category.id)).toMatchObject({ ok: true });
    expect(await row(product.id)).toMatchObject({
      itemId: ids.product,
      newValue: { name: 'Nokia', categoryId: 'real-1' },
      scopeKeys: [`product:${ids.product}`, 'category:real-1'],
    });
    expect((await row(price.id)).newValue).toBe('[real-1]');
    expect(await approve(price.id)).toMatchObject({
      code: 'PARENT_NOT_APPROVED',
    });

    live.set('product:real-2:price', 3);
    expect(await approve(product.id)).toMatchObject({ ok: true });
    expect(await row(price.id)).toMatchObject({
      itemId: 'real-2',
      oldValue: 3,
      scopeKeys: expect.arrayContaining(['product:real-2', 'category:real-1']),
      lockKeys: ['product:real-2:price'],
      status: 'WAITING',
    });
    // The creations keep their placeholder, which is how they are known.
    expect((await row(product.id)).itemId).toBe(ids.product);

    await engine.refreshSuggestions();
    expect(await approve(price.id)).toMatchObject({ ok: true });
    expect(live.get('product:real-2:price')).toBe('[real-1]');
    expect(read.filter((id) => ph.findPlaceholders(id).length)).toEqual([]);
  });

  it('rebases a child left behind by a crash, once', async () => {
    const { category, product, price } = await family();
    const crash = async () => {
      await prisma.suggestion.update({
        where: { id: category.id },
        data: { status: 'APPROVED', resultId: 'c1' },
      });
      await prisma.suggestion.update({
        where: { id: product.id },
        data: { status: 'APPROVED', resultId: 'p1' },
      });
    };
    await crash();
    live.set('product:p1:price', 9);

    await engine.refreshSuggestions();
    const once = await row(price.id);
    await engine.refreshSuggestions();

    expect(once).toMatchObject({
      itemId: 'p1',
      newValue: '[c1]',
      oldValue: 9,
      status: 'WAITING',
    });
    expect((await row(price.id)).updatedAt).toEqual(once.updatedAt);
    expect(await approve(price.id)).toMatchObject({ ok: true });
  });

  it('rebases at approval too', async () => {
    const category = ph.newPlaceholderId();
    const parent = await saved(newThing('category', category, { name: 'A' }));
    live.set('product:p1:category', 'old');
    const move = await saved(change('product', 'p1', 'category', category));
    await prisma.suggestion.update({
      where: { id: parent.id },
      data: { status: 'APPROVED', resultId: 'c1' },
    });

    expect(await approve(move.id)).toMatchObject({ ok: true });
    expect(live.get('product:p1:category')).toBe('c1');
  });

  it('uses the real id when the thing was approved already', async () => {
    const category = ph.newPlaceholderId();
    const parent = await saved(newThing('category', category, { name: 'A' }));
    expect(await approve(parent.id)).toMatchObject({ ok: true });
    live.set('product:p1:category', 'old');

    const move = await saved(change('product', 'p1', 'category', category));
    const rename = await saved(change('category', category, 'name', 'B'));

    expect(move.newValue).toBe('real-1');
    expect(rename).toMatchObject({ itemId: 'real-1', oldValue: 'A' });
    expect((await row(move.id)).parentIds).toEqual([]);
    expect(
      await engine.suggestChange(
        newThing('category', category, { name: 'again' }),
      ),
    ).toMatchObject({ code: 'NOT_WAITING' });
  });

  it('takes pictures for a new thing with only a handler', async () => {
    const product = ph.newPlaceholderId();
    const parent = await saved(newThing('product', product, { name: 'A' }));

    const pictures = await saved({
      ...change('product', product, 'images', ['a.jpg']),
      action: 'dep.images',
    });
    expect(pictures.oldValue).toBeNull();
    expect((await row(pictures.id)).parentIds).toEqual([parent.id]);
    expect(await approve(pictures.id)).toMatchObject({
      code: 'PARENT_NOT_APPROVED',
    });

    await approve(parent.id);
    expect((await row(pictures.id)).oldValue).toEqual([]);
    expect(await approve(pictures.id)).toMatchObject({ ok: true });
    expect(live.get('product:real-1:images')).toEqual(['a.jpg']);
  });

  it('keeps the children and group of a re-saved creation', async () => {
    const { ids, category, product, price } = await family();
    const other = ph.newPlaceholderId();
    const second = await saved(newThing('category', other, { name: 'Other' }));

    const moved = await saved(
      newThing('product', ids.product, { name: 'Nokia', categoryId: other }),
    );

    expect((await row(product.id)).status).toBe('REPLACED');
    expect((await row(moved.id)).parentIds).toEqual([second.id]);
    const child = await row(price.id);
    expect(child.parentIds).toEqual([category.id, moved.id].sort());
    expect(child.scopeKeys).toContain(`category:${other}`);
    expect((await row(category.id)).groupId).toBe(moved.groupId);
    expect(child.groupId).toBe(moved.groupId);
  });

  it('drops the scope a re-saved creation has left', async () => {
    const product = ph.newPlaceholderId();
    await saved(
      newThing('product', product, { name: 'A', categoryId: 'from' }),
    );
    const price = await saved(change('product', product, 'price', 1));

    await saved(newThing('product', product, { name: 'A', categoryId: 'to' }));

    expect((await row(price.id)).scopeKeys).toEqual([
      `product:${product}`,
      'category:to',
    ]);
  });

  it('refuses a circle of dependencies', async () => {
    const a = ph.newPlaceholderId();
    const b = ph.newPlaceholderId();
    const c = ph.newPlaceholderId();
    await saved(newThing('category', a, { name: 'A' }));
    await saved(newThing('category', b, { name: 'B', parentId: a }));
    await saved(newThing('category', c, { name: 'C', parentId: b }));

    expect(
      await engine.suggestChange(
        newThing('category', a, { name: 'A', parentId: c }),
      ),
    ).toMatchObject({ code: 'REFUSED' });
    expect(
      await prisma.suggestion.count({ where: { status: 'WAITING' } }),
    ).toBe(3);
  });

  it('lists dependents once, parents first, and closes them all', async () => {
    const { category, product, price } = await family();

    expect(
      (await engine.waitingDependents(category.id)).map((s) => s.id),
    ).toEqual([product.id, price.id]);
    expect(await engine.countWaitingChildren(category.id)).toBe(2);
    expect(await engine.rejectSuggestions([category.id], boss)).toMatchObject([
      {
        outcome: {
          code: 'HAS_WAITING_CHILDREN',
          waitingChildren: 2,
          dependents: [{ id: product.id }, { id: price.id }],
        },
      },
    ]);

    await engine.rejectSuggestion(category.id, boss);
    for (const { id } of [product, price]) {
      // eslint-disable-next-line no-await-in-loop
      expect(await row(id)).toMatchObject({ status: 'REJECTED', locks: [] });
    }
  });

  it('decides a selected family in the right order', async () => {
    const first = await family();
    // What the product to be made will answer for its price.
    live.set('product:real-2:price', 3);
    const results = await engine.approveSuggestions(
      [first.price.id, first.product.id, first.category.id],
      boss,
      { revalidator },
    );
    expect(results).toMatchObject([
      { id: first.category.id, outcome: { ok: true } },
      { id: first.product.id, outcome: { ok: true } },
      { id: first.price.id, outcome: { ok: true } },
    ]);

    await prisma.suggestion.deleteMany({});
    const second = await family();
    expect(
      await engine.rejectSuggestions(
        [second.category.id, second.price.id, second.product.id],
        boss,
      ),
    ).toMatchObject([
      { id: second.price.id, outcome: { ok: true } },
      { id: second.product.id, outcome: { ok: true } },
      { id: second.category.id, outcome: { ok: true } },
    ]);
  });

  it('refuses deleting what a new thing sits under, at any depth', async () => {
    const category = ph.newPlaceholderId();
    const product = ph.newPlaceholderId();
    live.set('category:root:delete', false);
    await saved(
      newThing('category', category, { name: 'A', parentId: 'root' }),
    );
    await saved(
      newThing('product', product, { name: 'B', categoryId: category }),
    );
    const price = await saved(change('product', product, 'price', 1));

    expect(price.scopeKeys).toContain('category:root');
    expect(
      await engine.suggestChange(
        change('category', 'root', 'delete', true, bob),
      ),
    ).toMatchObject({ code: 'INSIDE_WAITING' });
  });
});
