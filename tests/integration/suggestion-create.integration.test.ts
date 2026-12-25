import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type * as Engine from '@/lib/suggestions/engine';
import type * as Registry from '@/lib/suggestions/registry';
import type * as Requests from '@/lib/suggestions/requests';

import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

const RUN = `cr${Date.now()}`;
const revalidator = { revalidate: async () => {} };

type Author = { id: string; name: string };

describe('Suggested new categories and brands (integration)', () => {
  let prisma: PrismaClient;
  let engine: typeof Engine;
  let registry: typeof Registry;
  let requests: typeof Requests;

  let ann: Author;
  let bob: Author;
  let boss: Author;
  let liveId: string;
  let n = 0;

  const unique = (name: string) => `${RUN} ${name} ${n}`;

  const form = (
    fields: Record<string, string>,
    hasFiles = false,
  ): Requests.HelperForm => ({
    fields: Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [key, [value]]),
    ),
    hasFiles,
  });
  const names = (en: string, ru?: string) => JSON.stringify({ en, ru });

  const changesOf = (request: Requests.HelperRequest) => {
    if (!('changes' in request)) {
      throw new Error(`refused: ${JSON.stringify(request)}`);
    }
    return request.changes;
  };

  /** What the route gate does with a builder's answer. */
  const send = (author: Author, request: Requests.HelperRequest) =>
    engine.suggestChanges(
      changesOf(request).map((change) => ({ ...change, author })),
    );

  const sent = async (author: Author, request: Requests.HelperRequest) => {
    const outcome = await send(author, request);
    if (outcome.ok === false) {
      throw new Error(`refused: ${outcome.code} ${outcome.reason ?? ''}`);
    }
    expect(outcome.suggestions).toHaveLength(1);
    return outcome.suggestions[0];
  };

  const newCategory = async (
    author: Author,
    en: string,
    fields: Record<string, string> = {},
  ) =>
    sent(
      author,
      await requests.categoryCreateRequest(
        form({ name: names(en), ...fields }),
        author.id,
      ),
    );

  const newBrand = async (author: Author, name: string) =>
    sent(author, await requests.brandCreateRequest({ name }));

  const approve = (id: string) =>
    engine.approveSuggestion(id, boss, { revalidator });
  const approved = async (id: string) => {
    const outcome = await approve(id);
    if (outcome.ok === false) {
      throw new Error(`refused: ${outcome.code} ${outcome.reason ?? ''}`);
    }
    return outcome.suggestion.resultId!;
  };
  const rowOf = (id: string) =>
    prisma.suggestion.findUniqueOrThrow({
      where: { id },
      include: { parents: true },
    });
  const card = async (id: string) => {
    const row = await rowOf(id);
    return registry.getSuggestionHandler(row.action)!.describe(row);
  };
  const liveCategories = () =>
    prisma.category.count({ where: { name: { contains: RUN } } });

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    engine = await import('@/lib/suggestions/engine');
    registry = await import('@/lib/suggestions/registry');
    requests = await import('@/lib/suggestions/requests');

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
    n += 1;
    liveId = (
      await prisma.category.create({
        data: { name: names(unique('Live')), slug: `${RUN}-live-${n}` },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.suggestion.deleteMany({}).catch(() => {});
    await prisma.category
      .updateMany({
        where: { name: { contains: RUN } },
        data: { predecessorId: null },
      })
      .catch(() => {});
    await prisma.category
      .deleteMany({ where: { name: { contains: RUN } } })
      .catch(() => {});
    await prisma.brand
      .deleteMany({ where: { name: { startsWith: RUN } } })
      .catch(() => {});
    await prisma.$disconnect();
    teardownIntegrationWorker();
  });

  it('creates nothing until approved, then the parent before its child', async () => {
    const parent = await newCategory(ann, unique('Phones'), {
      popular: 'true',
    });
    const child = await newCategory(ann, unique('Cases'), {
      predecessorId: parent.itemId,
      popular: 'true',
    });
    expect(await liveCategories()).toBe(1);
    expect(child.newValue).toMatchObject({ popular: false });
    expect((await rowOf(child.id)).parents.map((p) => p.id)).toEqual([
      parent.id,
    ]);

    const shown = await card(child.id);
    expect(shown.itemName).toBe(unique('Cases'));
    expect(shown.lines).toContainEqual({
      label: 'approvalFieldParentCategory',
      from: null,
      to: unique('Phones'),
    });
    expect(JSON.stringify(shown)).not.toContain('new-');

    expect(await approve(child.id)).toMatchObject({
      ok: false,
      code: 'PARENT_NOT_APPROVED',
    });
    const parentId = await approved(parent.id);
    const childId = await approved(child.id);
    expect(
      await prisma.category.findUniqueOrThrow({ where: { id: childId } }),
    ).toMatchObject({ predecessorId: parentId, popular: false });
    expect(
      await prisma.category.findUniqueOrThrow({ where: { id: parentId } }),
    ).toMatchObject({ popular: true });

    // An approved placeholder stands for the real category.
    const renamed = changesOf(
      await requests.categoryEditRequest(
        parent.itemId,
        form({ name: names(unique('Phones'), 'Телефоны') }),
        bob.id,
      ),
    );
    expect(renamed).toMatchObject([
      { action: 'category.rename', itemId: parentId, field: 'name.ru' },
    ]);
  });

  it('refuses taken names, a full popular list, bad picture links and lost parents', async () => {
    expect(
      await send(
        ann,
        await requests.categoryCreateRequest(
          form({ name: names(unique('Live')) }),
          ann.id,
        ),
      ),
    ).toMatchObject({ ok: false, code: 'REFUSED' });

    const first = await newCategory(ann, unique('Same'));
    expect(
      await send(
        bob,
        await requests.categoryCreateRequest(
          form({ name: names(unique('Same')) }),
          bob.id,
        ),
      ),
    ).toMatchObject({ ok: false, code: 'HELD_BY_OTHER', heldBy: 'Ann' });

    // A file that was not kept is never dropped silently.
    expect(
      await requests.categoryCreateRequest(
        form({ name: names(unique('Pic')) }, true),
        ann.id,
      ),
    ).toEqual({ needsApproval: true });
    expect(
      await requests.categoryCreateRequest(
        form({ name: names(unique('Pic')), imageUrl: '/etc/passwd' }),
        ann.id,
      ),
    ).toMatchObject({ status: 400 });
    expect(
      await requests.categoryCreateRequest(
        form({ name: names(unique('Sub')), predecessorId: first.itemId }),
        bob.id,
      ),
    ).toMatchObject({ status: 404 });

    // Taken by an admin after the suggestion.
    await prisma.category.create({
      data: {
        name: names(unique('Same')),
        slug: unique('Same').toLowerCase().replace(/ /g, '-'),
      },
    });
    expect(await approve(first.id)).toMatchObject({
      ok: false,
      code: 'APPLY_REFUSED',
    });

    const brand = await newBrand(ann, unique('Acme'));
    expect(
      await send(
        bob,
        await requests.brandCreateRequest({ name: unique('ACME') }),
      ),
    ).toMatchObject({ ok: false, code: 'HELD_BY_OTHER' });
    const brandId = await approved(brand.id);
    expect(
      await send(
        bob,
        await requests.brandCreateRequest({ name: unique('Acme') }),
      ),
    ).toMatchObject({ ok: false, code: 'REFUSED' });
    expect(
      await prisma.brand.findUniqueOrThrow({ where: { id: brandId } }),
    ).toMatchObject({ name: unique('Acme') });
  });

  it('refuses a corrected value it could not apply', async () => {
    const row = await newCategory(ann, unique('Fix'));
    const value = row.newValue as Record<string, unknown>;
    for (const name of ['Plain', '["a"]', '{"en":5}']) {
      expect(
        await engine.correctSuggestion(row.id, ann, { ...value, name }),
      ).toMatchObject({ ok: false, code: 'REFUSED' });
    }

    // Anything beyond the three fields is not passed on.
    const outcome = await engine.correctSuggestion(row.id, ann, {
      ...value,
      name: names(unique('Fixed')),
      image: 'x',
    });
    if (outcome.ok === false) throw new Error(outcome.code);
    const madeId = await approved(outcome.suggestion.id);
    expect(
      await prisma.category.findUniqueOrThrow({ where: { id: madeId } }),
    ).toMatchObject({ name: names(unique('Fixed')), imgUrl: null });
  });

  it('folds the author’s edits into the waiting creation', async () => {
    const parent = await newCategory(ann, unique('Top'));
    const child = await newCategory(ann, unique('Kid'), {
      predecessorId: parent.itemId,
    });

    const renamed = await sent(
      ann,
      await requests.categoryEditRequest(
        parent.itemId,
        form({ name: names(unique('Renamed')), imageUrl: '' }),
        ann.id,
      ),
    );
    expect(renamed).toMatchObject({
      action: 'category.create',
      itemId: parent.itemId,
    });
    expect((await rowOf(parent.id)).status).toBe('REPLACED');
    expect((await rowOf(child.id)).parents.map((p) => p.id)).toEqual([
      renamed.id,
    ]);
    expect(
      await requests.categoryEditRequest(
        parent.itemId,
        form({ name: names(unique('Renamed')) }),
        ann.id,
      ),
    ).toEqual({ changes: [] });

    const hierarchy = (categoryId: string, extra: object, who = ann) =>
      requests.categoryHierarchyRequest({ categoryId, ...extra }, who.id);

    // Under itself or its own child.
    for (const newPredecessorId of [parent.itemId, child.itemId]) {
      expect(
        await send(
          ann,
          await hierarchy(parent.itemId, {
            action: 'setParent',
            newPredecessorId,
          }),
        ),
      ).toMatchObject({ ok: false, code: 'REFUSED' });
    }
    expect(
      await hierarchy(parent.itemId, {
        action: 'reorderSibling',
        direction: 'up',
      }),
    ).toMatchObject({ status: 400 });
    expect(
      await hierarchy(
        parent.itemId,
        { action: 'setPopular', popular: true },
        bob,
      ),
    ).toMatchObject({ status: 404 });
    expect(
      await requests.categoryEditRequest(
        parent.itemId,
        form({ imageUrl: 'https://x.test/a.png' }),
        ann.id,
      ),
    ).toMatchObject({
      changes: [{ action: 'category.images', itemId: parent.itemId }],
    });

    // The child moves to a live category: it no longer depends.
    const moved = await sent(
      ann,
      await hierarchy(child.itemId, {
        action: 'setParent',
        newPredecessorId: liveId,
      }),
    );
    expect((await rowOf(moved.id)).parents).toEqual([]);

    const brand = await newBrand(ann, unique('Old'));
    const brandAgain = await sent(
      ann,
      await requests.brandRenameRequest(
        { id: brand.itemId, name: unique('New') },
        ann.id,
      ),
    );
    expect(brandAgain).toMatchObject({
      action: 'brand.create',
      itemId: brand.itemId,
    });
    expect(
      await requests.brandRenameRequest(
        { id: brand.itemId, name: 'x' },
        bob.id,
      ),
    ).toMatchObject({ status: 404 });
  });

  it('takes a waiting category as the new parent of a live one', async () => {
    const parent = await newCategory(ann, unique('Home'));
    const move = await sent(
      ann,
      await requests.categoryHierarchyRequest(
        {
          action: 'setParent',
          categoryId: liveId,
          newPredecessorId: parent.itemId,
        },
        ann.id,
      ),
    );
    expect((await rowOf(move.id)).parents.map((p) => p.id)).toEqual([
      parent.id,
    ]);
    expect((await card(move.id)).lines[0].to).toBe(unique('Home'));

    // The new category can't then go under the one waiting to move into it.
    expect(
      await send(
        ann,
        await requests.categoryHierarchyRequest(
          {
            action: 'setParent',
            categoryId: parent.itemId,
            newPredecessorId: liveId,
          },
          ann.id,
        ),
      ),
    ).toMatchObject({ ok: false, code: 'REFUSED' });

    const parentId = await approved(parent.id);
    await approved(move.id);
    expect(
      await prisma.category.findUniqueOrThrow({ where: { id: liveId } }),
    ).toMatchObject({ predecessorId: parentId });
  });

  it('takes a waiting category and brand on a live product', async () => {
    const product = await prisma.product.create({
      data: {
        name: names(unique('Product')),
        slug: `${RUN}-product-${n}`,
        categoryId: liveId,
      },
    });
    const category = await newCategory(ann, unique('Shelf'));
    const brand = await newBrand(ann, unique('Maker'));
    const outcome = await send(
      ann,
      await requests.productEditRequest(
        product.id,
        form({ categoryId: category.itemId, brandId: brand.itemId }),
        ann.id,
      ),
    );
    if (outcome.ok === false) throw new Error(outcome.code);
    const [toCategory, toBrand] = outcome.suggestions;
    expect((await card(toCategory.id)).lines[0].to).toBe(unique('Shelf'));
    expect((await card(toBrand.id)).lines[0].to).toBe(unique('Maker'));

    const categoryId = await approved(category.id);
    const brandId = await approved(brand.id);
    await approved(toCategory.id);
    await approved(toBrand.id);
    expect(
      await prisma.product.findUniqueOrThrow({ where: { id: product.id } }),
    ).toMatchObject({ categoryId, brandId });
    await prisma.product.delete({ where: { id: product.id } });
  });
});
