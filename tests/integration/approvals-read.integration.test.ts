import { randomUUID } from 'node:crypto';
import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks, RequestMethod } from 'node-mocks-http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type {
  ApprovalCard,
  ApprovalItemList,
  ApprovalList,
} from '@/lib/suggestions/apiTypes';
import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal, StaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;

const ROUTES = {
  list: () => import('@/pages/api/approvals/index.page'),
  counts: () => import('@/pages/api/approvals/counts.page'),
  item: () => import('@/pages/api/approvals/item.page'),
};
type Route = keyof typeof ROUTES;

describe('Approvals read API (integration)', () => {
  let prisma: PrismaClient;
  let engine: typeof import('@/lib/suggestions/engine');
  let helper: StaffPrincipal;
  let other: StaffPrincipal;
  let admin: StaffPrincipal;
  let buyer: StaffPrincipal;
  const brandIds: string[] = [];
  const ids = { category: '', product: '', price: '' };

  const call = async (
    route: Route,
    who: StaffPrincipal | null,
    query: Record<string, string> = {},
    method: RequestMethod = 'GET',
  ) => {
    const handler = (await ROUTES[route]()).default as Handler;
    const { req, res } = createMocks({
      method,
      url: `/api/approvals/${route}`,
      query,
      cookies: {},
      headers: who ? { authorization: `Bearer ${who.accessToken}` } : {},
    });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    const raw = res._getData() as string;
    return {
      status: res._getStatusCode(),
      body: raw ? JSON.parse(raw) : {},
    };
  };

  const list = async (
    who: StaffPrincipal,
    query: Record<string, string> = {},
  ) => (await call('list', who, query)).body.data as ApprovalList;

  const item = async (
    who: StaffPrincipal,
    query: Record<string, string>,
  ): Promise<ApprovalItemList> => (await call('item', who, query)).body.data;

  const suggest = async (
    who: StaffPrincipal,
    action: string,
    itemType: string,
    itemId: string,
    field: string,
    newValue: unknown,
  ) => {
    const outcome = await engine.suggestChange({
      author: {
        id: who.userId,
        name: who === helper ? 'Ayna' : 'Berdi',
      },
      action,
      itemType,
      itemId,
      field,
      newValue,
    });
    if (outcome.ok === false) throw new Error(outcome.code);
    return outcome.suggestion;
  };

  const suggestAmount = (who: StaffPrincipal, usd: string) =>
    suggest(who, 'price.edit', 'price', ids.price, 'amount', {
      price: usd,
      priceInTmt: String(Number(usd) * 20),
    });

  const suggestRename = (who: StaffPrincipal, index: number) =>
    suggest(
      who,
      'brand.rename',
      'brand',
      brandIds[index],
      'name',
      `Read Renamed ${index}`,
    );

  const cardOf = (cards: ApprovalCard[], id: string) =>
    cards.find((card) => card.id === id)!;

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    engine = await import('@/lib/suggestions/engine');

    helper = await createStaffPrincipal(prisma, UserRole.HELPER);
    other = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    buyer = await createStaffPrincipal(prisma, UserRole.FREE);

    for (let i = 0; i < 25; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const brand = await prisma.brand.create({
        data: { name: `Read Brand ${i}` },
      });
      brandIds.push(brand.id);
    }
    ids.category = (
      await prisma.category.create({
        data: {
          name: JSON.stringify({ en: 'Read Category' }),
          slug: `read-category-${Date.now()}`,
        },
      })
    ).id;
    ids.price = (
      await prisma.prices.create({
        data: { name: 'Read Price', price: '10', priceInTmt: '200' },
      })
    ).id;
    ids.product = (
      await prisma.product.create({
        data: {
          name: JSON.stringify({ en: 'Read Phone' }),
          slug: `read-phone-${Date.now()}`,
          categoryId: ids.category,
          brandId: brandIds[0],
          imgUrls: ['https://example.test/read.jpg'],
          price: `[${ids.price}]`,
          cachedPrice: 200,
        },
      })
    ).id;
    await prisma.prices.update({
      where: { id: ids.price },
      data: { productId: ids.product },
    });
  }, 180_000);

  beforeEach(async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.user.update({
      where: { id: helper.userId },
      data: { grade: 'HELPER', deletedAt: null },
    });
    await prisma.prices.update({
      where: { id: ids.price },
      data: { price: '10' },
    });
  });

  afterAll(async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.product.deleteMany({ where: { id: ids.product } });
    await prisma.category.deleteMany({ where: { id: ids.category } });
    await prisma.prices.deleteMany({ where: { id: ids.price } });
    await prisma.brand.deleteMany({ where: { id: { in: brandIds } } });
    await prisma.user.deleteMany({
      where: {
        id: {
          in: [helper.userId, other.userId, admin.userId, buyer.userId],
        },
      },
    });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  it('gives customers and guests nothing, and takes only GET', async () => {
    await suggestRename(helper, 1);
    for (const route of Object.keys(ROUTES) as Route[]) {
      const query = { itemType: 'brand' };
      // eslint-disable-next-line no-await-in-loop
      for (const who of [buyer, null]) {
        // eslint-disable-next-line no-await-in-loop
        const { status, body } = await call(route, who, query);
        expect(status).toBe(401);
        expect(body.data).toBeUndefined();
      }
      // eslint-disable-next-line no-await-in-loop
      expect((await call(route, admin, query, 'POST')).status).toBe(405);
    }
  });

  it('refuses a query it does not understand', async () => {
    expect((await call('list', admin, { tab: 'all' })).status).toBe(400);
    expect((await call('list', admin, { kind: 'user' })).status).toBe(400);
    expect((await call('list', admin, { cursor: 'x' })).status).toBe(400);
    expect((await call('item', admin)).status).toBe(400);
  });

  it('shows a Helper only their own, and an Admin everything', async () => {
    const mine = await suggestRename(helper, 1);
    const theirs = await suggestRename(other, 2);

    const all = await list(admin);
    expect(all.items.map((card) => card.id).sort()).toEqual(
      [mine.id, theirs.id].sort(),
    );
    expect(all.counts).toEqual({ waiting: 2, outdated: 0 });
    expect(all.authors).toEqual([
      { id: helper.userId, name: 'Ayna', state: 'active' },
      { id: other.userId, name: 'Berdi', state: 'active' },
    ]);
    const filtered = await list(admin, { author: other.userId });
    expect(filtered.items.map((card) => card.id)).toEqual([theirs.id]);
    expect((await list(admin, { kind: 'price' })).items).toEqual([]);

    // Asking for somebody else's changes nothing for a Helper.
    const own = await list(helper, { author: other.userId });
    expect(own.items.map((card) => card.id)).toEqual([mine.id]);
    expect(own.counts).toEqual({ waiting: 1, outdated: 0 });
    expect(own.authors).toHaveLength(1);
    expect((await call('counts', helper)).body.data).toEqual({
      waiting: 1,
      outdated: 0,
    });
    const items = await item(helper, { itemType: 'brand' });
    expect(items.total).toBe(1);

    expect(own.items[0]).toMatchObject({
      isMine: true,
      wantedValue: 'Read Renamed 1',
      actions: {
        approve: false,
        reject: false,
        correct: true,
        withdraw: true,
        dismiss: false,
      },
    });
    expect(cardOf(all.items, mine.id)).toMatchObject({
      isMine: false,
      actions: {
        approve: true,
        reject: true,
        correct: false,
        withdraw: false,
        dismiss: false,
      },
    });
    expect(cardOf(all.items, mine.id).wantedValue).toBeUndefined();
  });

  it('describes a price change in words, under its product', async () => {
    const row = await suggestAmount(helper, '20');

    const [card] = (await list(admin)).items;

    expect(card).toMatchObject({
      id: row.id,
      status: 'WAITING',
      kind: 'price',
      itemName: 'Read Price',
      pictureUrl: 'https://example.test/read.jpg',
      group: { key: `product:${ids.product}`, name: 'Read Phone' },
      needsConfirm: true,
      isDeletion: false,
      waitingChildren: 0,
    });
    expect(card.lines).toEqual([
      { label: 'approvalFieldPriceUsd', from: '10', to: '20' },
      { label: 'approvalFieldPriceTmt', from: '200', to: '400' },
    ]);
    expect(card.warnings).toContain('approvalWarningBigChange');
  });

  it('includes a price in the cards of its product', async () => {
    const price = await suggestAmount(helper, '11');
    const name = await suggest(
      other,
      'product.edit',
      'product',
      ids.product,
      'name.en',
      'Read Phone 2',
    );
    await suggestRename(other, 3);

    const forProduct = await item(admin, {
      itemType: 'product',
      id: ids.product,
    });
    expect(forProduct.total).toBe(2);
    expect(forProduct.items.map((card) => card.id).sort()).toEqual(
      [price.id, name.id].sort(),
    );
    const forPrice = await item(admin, { itemType: 'price', id: ids.price });
    expect(forPrice.items.map((card) => card.id)).toEqual([price.id]);
  });

  it('flags a deletion and counts the children a reject takes along', async () => {
    const parent = await suggestRename(helper, 4);
    const child = await engine.suggestChange({
      author: { id: helper.userId, name: 'Ayna' },
      action: 'brand.rename',
      itemType: 'brand',
      itemId: brandIds[5],
      field: 'name',
      newValue: 'Read Child',
      parentId: parent.id,
    });
    expect(child.ok).toBe(true);
    const deletion = await suggest(
      helper,
      'price.delete',
      'price',
      ids.price,
      'delete',
      true,
    );

    const { items } = await list(admin);

    expect(cardOf(items, parent.id).waitingChildren).toBe(1);
    expect(cardOf(items, deletion.id)).toMatchObject({
      isDeletion: true,
      warnings: ['approvalWarningDelete'],
    });
    const mine = cardOf((await list(helper)).items, deletion.id);
    expect(mine.actions.correct).toBe(false);
  });

  it('moves a card the Admin overtook to Outdated, with the live value', async () => {
    const row = await suggestAmount(helper, '12');
    await prisma.prices.update({
      where: { id: ids.price },
      data: { price: '15' },
    });

    const waiting = await list(admin);
    expect(waiting.items).toEqual([]);
    expect(waiting.counts).toEqual({ waiting: 0, outdated: 1 });

    const [card] = (await list(admin, { tab: 'outdated' })).items;
    expect(card).toMatchObject({
      id: row.id,
      status: 'OUTDATED',
      lines: [
        { from: '10', to: '12', live: '15' },
        { from: '200', to: '240', live: '200' },
      ],
      needsConfirm: false,
      actions: { approve: false, reject: false, dismiss: true },
    });
    const [own] = (await list(helper, { tab: 'outdated' })).items;
    expect(own.actions.dismiss).toBe(false);
  });

  it('keeps a failed card in Outdated until it is dismissed', async () => {
    const row = await suggestRename(helper, 6);
    await prisma.suggestionLock.deleteMany({});
    await prisma.suggestion.update({
      where: { id: row.id },
      data: {
        status: 'FAILED',
        failureReason: 'Approval was interrupted',
        decidedAt: new Date(),
      },
    });

    const [card] = (await list(admin, { tab: 'outdated' })).items;
    expect(card).toMatchObject({
      status: 'FAILED',
      // Never the stored error text.
      failureReason: 'approvalFailedHalfDone',
      actions: { dismiss: true },
    });
    expect((await list(admin, { tab: 'history' })).items).toEqual([]);

    await engine.dismissSuggestion(row.id);
    expect((await list(admin, { tab: 'outdated' })).items).toEqual([]);
    const [old] = (await list(admin, { tab: 'history' })).items;
    expect(old).toMatchObject({ id: row.id, dismissed: true });
  });

  it('expires old cards and keeps reject reasons in the history', async () => {
    const stale = await suggestRename(helper, 7);
    const refused = await suggestRename(helper, 8);
    await prisma.suggestion.update({
      where: { id: stale.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await call('counts', admin)).body.data.waiting).toBe(1);
    await engine.rejectSuggestion(
      refused.id,
      { id: admin.userId, name: 'Boss' },
      'Not needed',
    );

    expect((await list(helper)).items).toEqual([]);
    const { items } = await list(helper, { tab: 'history' });
    expect(cardOf(items, stale.id).status).toBe('EXPIRED');
    expect(cardOf(items, refused.id)).toMatchObject({
      status: 'REJECTED',
      reason: 'Not needed',
      deciderName: 'Boss',
    });
  });

  it('keeps the cards of users who were deleted for good', async () => {
    const gone = await createStaffPrincipal(prisma, UserRole.HELPER);
    const decider = await createStaffPrincipal(prisma, UserRole.ADMIN);
    const row = await suggestRename(gone, 0);
    await suggestRename(helper, 1);
    await prisma.suggestion.update({
      where: { id: row.id },
      data: { deciderId: decider.userId, deciderName: 'Chief' },
    });

    await prisma.user.deleteMany({
      where: { id: { in: [gone.userId, decider.userId] } },
    });

    expect(
      await prisma.suggestion.findUnique({ where: { id: row.id } }),
    ).toMatchObject({
      authorId: null,
      authorName: 'Berdi',
      deciderId: null,
      deciderName: 'Chief',
    });
    const all = await list(admin, { tab: 'waiting' });
    expect(cardOf(all.items, row.id).author).toEqual({
      id: null,
      name: 'Berdi',
      state: 'deleted',
    });
    // Nothing to filter by without an id.
    expect(all.authors!.map(({ id }) => id)).toEqual([helper.userId]);
  });

  it('marks an author who was demoted or deleted', async () => {
    await suggestRename(helper, 9);
    const state = async () => (await list(admin)).items[0].author;

    await prisma.user.update({
      where: { id: helper.userId },
      data: { grade: 'FREE' },
    });
    expect(await state()).toMatchObject({ name: 'Ayna', state: 'demoted' });
    // The demoted account itself sees nothing any more.
    expect((await call('list', helper)).status).toBe(401);

    await prisma.user.update({
      where: { id: helper.userId },
      data: { grade: 'HELPER', deletedAt: new Date() },
    });
    expect(await state()).toMatchObject({ name: 'Ayna', state: 'deleted' });
  });

  it('shows new things by name, each change under the thing it is about', async () => {
    const newCategory = async (
      name: string,
      predecessorId: string | null,
    ): Promise<[string, string]> => {
      const itemId = `new-${randomUUID()}`;
      const row = await suggest(
        helper,
        'category.create',
        'category',
        itemId,
        'create',
        { name: JSON.stringify({ en: name }), predecessorId, popular: false },
      );
      return [row.id, itemId];
    };
    const [top, topId] = await newCategory('Read New', null);
    const [sub, subId] = await newCategory('Read Sub', topId);
    const brandId = `new-${randomUUID()}`;
    const brand = await suggest(
      helper,
      'brand.create',
      'brand',
      brandId,
      'create',
      { name: 'Read New Brand' },
    );
    const move = await suggest(
      helper,
      'product.category',
      'product',
      ids.product,
      'categoryId',
      subId,
    );
    const rebrand = await suggest(
      helper,
      'product.edit',
      'product',
      ids.product,
      'brandId',
      brandId,
    );

    /** Everything of a card that a screen shows. */
    const shown = (card: ApprovalCard) =>
      JSON.stringify([
        card.itemName,
        card.group.name,
        card.lines,
        card.warnings,
      ]);
    const { items } = await list(helper);
    items.forEach((card) => expect(shown(card)).not.toContain('new-'));
    const underPhone = { key: `product:${ids.product}`, name: 'Read Phone' };
    const underTop = { key: `category:${topId}`, name: 'Read New' };
    expect(cardOf(items, top)).toMatchObject({
      parentIds: [],
      group: underTop,
      pictureUrl: null,
      needsConfirm: false,
      waitingChildren: 2,
      actions: { correct: true },
      wantedValue: { predecessorId: null, popular: false },
    });
    expect(cardOf(items, sub)).toMatchObject({
      parentIds: [top],
      waitsFor: [{ id: top, kind: 'category', name: 'Read New' }],
      group: { key: `category:${subId}`, name: 'Read Sub' },
      itemName: 'Read Sub',
      waitingChildren: 1,
    });
    expect(cardOf(items, move.id)).toMatchObject({
      parentIds: [sub],
      waitsFor: [{ id: sub, kind: 'category', name: 'Read Sub' }],
      group: underPhone,
      needsConfirm: false,
      lines: [{ from: 'Read Category', to: 'Read New > Read Sub' }],
    });
    expect(cardOf(items, brand.id)).toMatchObject({
      itemName: 'Read New Brand',
      group: { key: `brand:${brandId}`, name: 'Read New Brand' },
      wantedValue: { name: 'Read New Brand' },
    });
    expect(cardOf(items, rebrand.id)).toMatchObject({
      parentIds: [brand.id],
      group: underPhone,
      lines: [{ from: 'Read Brand 0', to: 'Read New Brand' }],
    });
    expect((await item(admin, { itemType: 'brand' })).items).toHaveLength(1);
    expect((await item(admin, { itemType: 'category' })).total).toBe(2);

    const approved = await engine.approveSuggestion(
      top,
      { id: admin.userId, name: 'Boss' },
      { revalidator: { revalidate: async () => {} } },
    );
    expect(approved.ok).toBe(true);
    const made = (
      await prisma.suggestion.findUniqueOrThrow({ where: { id: top } })
    ).resultId!;

    const after = (await list(admin)).items;
    const [history] = (await list(admin, { tab: 'history' })).items;
    const real = { key: `category:${made}`, name: 'Read New' };
    expect(history).toMatchObject({ id: top, group: real });
    expect(cardOf(after, sub)).toMatchObject({
      parentIds: [top],
      // Approved already: nothing to wait for.
      waitsFor: [],
      group: { name: 'Read Sub' },
      lines: [
        { to: 'Read Sub' },
        { label: 'approvalFieldParentCategory', to: 'Read New' },
      ],
    });
    expect(cardOf(after, move.id).group).toMatchObject(underPhone);
    after.forEach((card) => expect(shown(card)).not.toContain('new-'));
    await prisma.category.delete({ where: { id: made } });
  });

  it('keeps waiting new things among 100 cards of an edit screen', async () => {
    for (let i = 0; i < 100; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const brand = await prisma.brand.create({
        data: { name: `Many Brand ${i}` },
      });
      // eslint-disable-next-line no-await-in-loop
      await suggest(
        helper,
        'brand.rename',
        'brand',
        brand.id,
        'name',
        `Many Renamed ${i}`,
      );
    }
    const made = await suggest(
      helper,
      'brand.create',
      'brand',
      `new-${randomUUID()}`,
      'create',
      { name: 'Read Made Last' },
    );

    const data = await item(helper, { itemType: 'brand' });

    expect(data.total).toBe(101);
    expect(data.items).toHaveLength(100);
    expect(data.items[0].id).toBe(made.id);
  });

  it('pages 20 at a time without gaps or repeats', async () => {
    const made: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      made.push((await suggestRename(helper, i)).id);
    }
    // Two cards of one moment, as one Save makes them.
    await prisma.suggestion.updateMany({
      where: { id: { in: made.slice(19, 21) } },
      data: { createdAt: new Date() },
    });

    const first = await list(admin);
    expect(first.items).toHaveLength(20);
    // Deciding a card of the first page must not shift the second.
    await engine.rejectSuggestion(first.items[0].id, {
      id: admin.userId,
      name: 'Boss',
    });
    const second = await list(admin, { cursor: first.nextCursor! });

    expect(second.items).toHaveLength(5);
    expect(second.nextCursor).toBeNull();
    expect(second.counts).toBeUndefined();
    const seen = [...first.items, ...second.items].map((card) => card.id);
    expect(new Set(seen)).toEqual(new Set(made));
  });

  it('keeps the changes of one thing on one page, whole for a filter', async () => {
    const made: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      made.push((await suggestRename(helper, i)).id);
    }
    // The newest four are about the thing of the very first one.
    const { itemId, oldValue } = await prisma.suggestion.findUniqueOrThrow({
      where: { id: made[0] },
    });
    await prisma.suggestion.updateMany({
      where: { id: { in: made.slice(21) } },
      data: { itemId, oldValue: oldValue! },
    });

    const first = await list(admin);
    const second = await list(admin, { cursor: first.nextCursor! });

    const idsOf = (cards: ApprovalCard[]) => cards.map((card) => card.id);
    expect(idsOf(first.items)).toEqual([
      made[0],
      ...made.slice(21),
      ...made.slice(1, 16),
    ]);
    expect(idsOf(second.items)).toEqual(made.slice(16, 21));
    expect(second.nextCursor).toBeNull();
  });

  it('puts a new price under the only product that uses it', async () => {
    const price = `new-${randomUUID()}`;
    const made = await suggest(
      helper,
      'price.create',
      'price',
      price,
      'create',
      {
        name: 'Read New Price',
        price: '7',
        priceInTmt: '140',
        displayPriceTmt: null,
        salePriceTmt: null,
        categoryId: null,
        productId: null,
        dollarRateId: null,
        isOutOfStock: false,
      },
    );
    expect(cardOf((await list(admin)).items, made.id).group).toEqual({
      key: `price:${price}`,
      name: 'Read New Price',
      pictureUrl: null,
    });

    const used = await suggest(
      helper,
      'product.edit',
      'product',
      ids.product,
      'price',
      price,
    );
    const { items } = await list(admin, { kind: 'price' });
    // Both, though only one of them is a price.
    expect(items.map((card) => card.id)).toEqual([made.id, used.id]);
    items.forEach((card) =>
      expect(card.group.key).toBe(`product:${ids.product}`),
    );
  });

  it('lists categories, brands, prices, then products, across pages', async () => {
    const made: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      made.push((await suggestRename(helper, i)).id);
    }
    // Only the stored kind decides the place; the newest ones go first here.
    const retype = (chosen: string[], itemType: string) =>
      prisma.suggestion.updateMany({
        where: { id: { in: chosen } },
        data: { itemType },
      });
    await retype(made.slice(0, 3), 'product');
    await retype(made.slice(3, 6), 'price');
    await retype(made.slice(23), 'category');

    const first = await list(admin);
    const second = await list(admin, { cursor: first.nextCursor! });

    expect(first.items).toHaveLength(20);
    expect([...first.items, ...second.items].map((card) => card.id)).toEqual([
      ...made.slice(23),
      ...made.slice(6, 23),
      ...made.slice(3, 6),
      ...made.slice(0, 3),
    ]);
  });
});
