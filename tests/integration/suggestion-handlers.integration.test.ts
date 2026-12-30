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
import type * as Registry from '@/lib/suggestions/registry';

import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

const RUN = `sh${Date.now()}`;
const revalidator = { revalidate: async () => {} };
const sleep = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe('Product and price suggestion handlers (integration)', () => {
  let prisma: PrismaClient;
  let engine: typeof Engine;
  let registry: typeof Registry;

  let ann: { id: string; name: string };
  let bob: { id: string; name: string };
  let boss: { id: string; name: string };

  let brandId: string;
  let otherBrandId: string;
  let parentId: string;
  let categoryId: string;
  let otherCategoryId: string;
  let rateId: number;
  let productId: string;
  let priceId: string;
  let freePriceId: string;
  let madeRate = false;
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
      itemType: action.startsWith('price.') ? 'price' : 'product',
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

  const approve = (id: string, confirmed = false) =>
    engine.approveSuggestion(id, boss, { revalidator, confirmed });

  const priceRow = (id = priceId) =>
    prisma.prices.findUniqueOrThrow({ where: { id } });
  const productRow = () =>
    prisma.product.findUniqueOrThrow({ where: { id: productId } });
  const statusOf = async (id: string) =>
    (await prisma.suggestion.findUniqueOrThrow({ where: { id } })).status;
  const locksOf = async (id: string) =>
    (await prisma.suggestionLock.findMany({ where: { suggestionId: id } }))
      .map((lock) => lock.key)
      .sort();

  /** The log is written after the answer: wait, then make sure no more come. */
  const activity = async () => {
    await sleep(400);
    return prisma.adminActivity.findMany({ where: { userId: boss.id } });
  };

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    // The engine alone brings the handlers.
    engine = await import('@/lib/suggestions/engine');
    registry = await import('@/lib/suggestions/registry');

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

    const brand = (name: string) =>
      prisma.brand.create({ data: { name: `${RUN} ${name}` } });
    brandId = (await brand('Acme')).id;
    otherBrandId = (await brand('Zed')).id;
    const category = (name: string, predecessorId?: string) =>
      prisma.category.create({
        data: {
          name: JSON.stringify({ en: name }),
          slug: `${RUN}-${name}`,
          predecessorId,
        },
      });
    parentId = (await category('Phones')).id;
    categoryId = (await category('Android', parentId)).id;
    otherCategoryId = (await category('Tablets')).id;

    let rate = await prisma.dollarRate.findFirst({
      where: { currency: 'TMT', isDefault: true },
    });
    if (!rate) {
      rate = await prisma.dollarRate.create({
        data: { rate: 20, name: RUN, isDefault: true },
      });
      madeRate = true;
    }
    rateId = rate.id;
    await prisma.dollarRate.update({
      where: { id: rateId },
      data: { rate: 20 },
    });
  }, 180_000);

  beforeEach(async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.adminActivity.deleteMany({ where: { userId: boss.id } });
    await prisma.dollarRate.update({
      where: { id: rateId },
      data: { rate: 20 },
    });
    n += 1;
    const price = (name: string, usd: string) =>
      prisma.prices.create({
        data: {
          name: `${RUN} ${name} ${n}`,
          price: usd,
          priceInTmt: String(Number(usd) * 20),
          displayPriceTmt: String(Number(usd) * 20),
          categoryId,
        },
      });
    priceId = (await price('Phone', '100')).id;
    freePriceId = (await price('Spare', '50')).id;
    productId = (
      await prisma.product.create({
        data: {
          name: JSON.stringify({ en: `Phone ${n}`, ru: `Телефон ${n}` }),
          slug: `${RUN}-phone-${n}`,
          brandId,
          categoryId,
          price: `[${priceId}]`,
          cachedPrice: 2000,
          imgUrls: ['/media/a.jpg'],
        },
      })
    ).id;
    await prisma.prices.update({
      where: { id: priceId },
      data: { productId },
    });
  });

  afterAll(async () => {
    await prisma.suggestion.deleteMany({}).catch(() => {});
    await prisma.product
      .deleteMany({ where: { slug: { startsWith: RUN } } })
      .catch(() => {});
    await prisma.prices
      .deleteMany({ where: { name: { startsWith: RUN } } })
      .catch(() => {});
    await prisma.category
      .deleteMany({ where: { slug: { startsWith: RUN } } })
      .catch(() => {});
    await prisma.brand
      .deleteMany({ where: { name: { startsWith: RUN } } })
      .catch(() => {});
    if (madeRate) {
      await prisma.dollarRate.delete({ where: { id: rateId } }).catch(() => {});
    }
    await prisma.$disconnect();
    teardownIntegrationWorker();
  });

  it('registers every product and price action with the engine', () => {
    [
      'product.edit',
      'product.description',
      'product.category',
      'product.stock',
      'price.edit',
      'price.delete',
    ].forEach((action) =>
      expect(registry.getSuggestionHandler(action)).toBeDefined(),
    );
  });

  it('changes a price only when approved, after "Are you sure?" for a jump', async () => {
    const card = await made(ann, 'price.edit', priceId, 'amount', {
      price: '150',
    });
    expect((await priceRow()).price).toBe('100');
    expect(card.scopeKeys).toEqual(
      expect.arrayContaining([
        `price:${priceId}`,
        `product:${productId}`,
        `category:${categoryId}`,
        `category:${parentId}`,
      ]),
    );
    const words = await registry
      .getSuggestionHandler('price.edit')!
      .describe(card);
    expect(words.lines).toEqual([
      { label: 'approvalFieldPriceUsd', from: '100', to: '150' },
      { label: 'approvalFieldPriceTmt', from: '2000', to: '3000' },
    ]);
    expect(words.warnings).toEqual(['approvalWarningBigChange']);
    expect(words.pictureUrl).toBe('/media/a.jpg');

    expect(await approve(card.id)).toMatchObject({ code: 'CONFIRM_REQUIRED' });
    expect((await priceRow()).price).toBe('100');
    expect(await approve(card.id, true)).toMatchObject({ ok: true });

    expect(await priceRow()).toMatchObject({
      price: '150',
      priceInTmt: '3000',
      displayPriceTmt: '3000',
    });
    expect((await productRow()).cachedPrice).toBe(3000);
    const log = await activity();
    expect(log).toHaveLength(1);
    expect(log[0].meta).toMatchObject({
      suggestedBy: 'Ann',
      approvedBy: 'Boss',
      suggestionId: card.id,
    });
  });

  it('leaves the price alone when rejected and keeps the reason', async () => {
    const card = await made(ann, 'price.edit', priceId, 'amount', {
      price: '110',
    });
    const outcome = await engine.rejectSuggestion(card.id, boss, 'Wrong price');
    expect(outcome).toMatchObject({
      suggestion: { status: 'REJECTED', reason: 'Wrong price' },
    });
    expect((await priceRow()).price).toBe('100');

    const log = await activity();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      userName: 'Boss',
      entity: 'PRICE',
      action: 'DECLINE',
      entityId: priceId,
    });
    expect(log[0].meta).toEqual({
      name: `${RUN} Phone ${n}`,
      // What was asked for, though none of it was done.
      changes: {
        price: { from: '100', to: '110' },
        priceInTmt: { from: '2000', to: '2200' },
      },
      suggestedAction: 'UPDATE',
      suggestionId: card.id,
      suggestedById: ann.id,
      suggestedBy: 'Ann',
      declinedBy: 'Boss',
      declineReason: 'Wrong price',
    });
    // A second decline does nothing, so it is not logged either.
    await engine.rejectSuggestion(card.id, boss);
    expect(await activity()).toHaveLength(1);
  });

  it('logs what was declined on a product and a deletion', async () => {
    const stock = await made(ann, 'product.stock', productId, 'stock', true);
    await engine.rejectSuggestion(stock.id, boss);
    const text = await made(
      ann,
      'product.description',
      productId,
      'description.ru',
      'Длинный текст',
    );
    await engine.rejectSuggestion(text.id, boss);
    const gone = await made(ann, 'price.delete', freePriceId, 'delete', true);
    await engine.rejectSuggestion(gone.id, boss);

    const metaOf = async (id: string) =>
      (await activity()).find(
        (row) => (row.meta as { suggestionId: string }).suggestionId === id,
      )!.meta;
    expect(await metaOf(stock.id)).toMatchObject({
      name: `Phone ${n}`,
      suggestedAction: 'UPDATE',
      changes: { outOfStock: { from: false, to: true } },
    });
    expect(await metaOf(text.id)).toMatchObject({
      changes: {},
      edited: ['description'],
    });
    expect(await metaOf(gone.id)).toMatchObject({
      name: `${RUN} Spare ${n}`,
      suggestedAction: 'DELETE',
    });
  });

  it('refuses a second Helper on a field and replaces the same one', async () => {
    const first = await made(ann, 'price.edit', priceId, 'amount', {
      price: '110',
    });
    expect(
      await suggest(bob, 'price.edit', priceId, 'amount', { price: '120' }),
    ).toMatchObject({ code: 'HELD_BY_OTHER', heldBy: 'Ann' });
    await made(ann, 'price.edit', priceId, 'amount', { price: '115' });
    expect(await statusOf(first.id)).toBe('REPLACED');
  });

  it('is outdated by an admin edit of the same figure, not by other changes', async () => {
    const card = await made(ann, 'price.edit', priceId, 'amount', {
      price: '110',
    });
    // Another field, and a rate change with the manat figures it brings.
    await prisma.dollarRate.update({
      where: { id: rateId },
      data: { rate: 21 },
    });
    await prisma.prices.update({
      where: { id: priceId },
      data: { name: `${RUN} renamed ${n}`, priceInTmt: '2100' },
    });
    expect(await approve(card.id)).toMatchObject({ ok: true });
    expect((await priceRow()).priceInTmt).toBe('2310');

    const next = await made(ann, 'price.edit', priceId, 'amount', {
      price: '120',
    });
    await prisma.prices.update({
      where: { id: priceId },
      data: { price: '105' },
    });
    expect(await approve(next.id)).toMatchObject({
      code: 'OUTDATED',
      suggestion: { liveValue: { price: '105' } },
    });
    expect((await priceRow()).price).toBe('105');
  });

  it('is outdated by an admin typing another manat figure', async () => {
    const card = await made(ann, 'price.edit', priceId, 'amount', {
      price: '110',
    });
    await prisma.prices.update({
      where: { id: priceId },
      data: { priceInTmt: '2500' },
    });
    expect(await approve(card.id)).toMatchObject({ code: 'OUTDATED' });
    expect(await priceRow()).toMatchObject({
      price: '100',
      priceInTmt: '2500',
    });

    const words = await registry
      .getSuggestionHandler('price.edit')!
      .describe(
        await prisma.suggestion.findUniqueOrThrow({ where: { id: card.id } }),
      );
    expect(words.lines).toContainEqual({
      label: 'approvalFieldPriceTmt',
      from: '2000',
      to: '2200',
    });
  });

  it('is outdated by an admin pinning another shown price', async () => {
    const card = await made(ann, 'price.edit', priceId, 'amount', {
      price: '110',
    });
    await prisma.prices.update({
      where: { id: priceId },
      data: { displayPriceTmt: '2999' },
    });
    expect(await approve(card.id)).toMatchObject({ code: 'OUTDATED' });
    expect((await priceRow()).displayPriceTmt).toBe('2999');
  });

  it('is not outdated when a rate change recalculates hand-set figures', async () => {
    await prisma.prices.update({
      where: { id: priceId },
      data: { priceInTmt: '2500', displayPriceTmt: '2600' },
    });
    const card = await made(ann, 'price.edit', priceId, 'amount', {
      price: '110',
    });
    // As the rate change writes them.
    await prisma.dollarRate.update({
      where: { id: rateId },
      data: { rate: 21 },
    });
    await prisma.prices.update({
      where: { id: priceId },
      data: { priceInTmt: '2100', displayPriceTmt: '2100' },
    });
    expect(await approve(card.id, true)).toMatchObject({ ok: true });
    expect((await priceRow()).priceInTmt).toBe('2310');
  });

  it('compares and describes each price at its own rate, reading the rates once', async () => {
    const own = await prisma.dollarRate.create({
      data: { rate: 19, name: `${RUN} own ${n}` },
    });
    try {
      await prisma.prices.update({
        where: { id: freePriceId },
        data: { price: '100', priceInTmt: '1900', dollarRateId: own.id },
      });
      const onDefault = await made(ann, 'price.edit', priceId, 'amount', {
        price: '110',
      });
      const onOwn = await made(ann, 'price.edit', freePriceId, 'amount', {
        price: '110',
      });
      // Both rates move, each price following its own.
      await prisma.dollarRate.update({
        where: { id: rateId },
        data: { rate: 21 },
      });
      await prisma.dollarRate.update({
        where: { id: own.id },
        data: { rate: 30 },
      });
      await prisma.prices.update({
        where: { id: priceId },
        data: { priceInTmt: '2100' },
      });
      await prisma.prices.update({
        where: { id: freePriceId },
        data: { priceInTmt: '3000' },
      });
      await engine.refreshSuggestions();
      expect(await statusOf(onDefault.id)).toBe('WAITING');
      expect(await statusOf(onOwn.id)).toBe('WAITING');

      const { sharedReads } = await import('@/lib/suggestions/sharedReads');
      const { default: client } = await import('@/lib/dbClient');
      const reads = sharedReads();
      const { describe: words } = registry.getSuggestionHandler('price.edit')!;
      const rateReads = vi.spyOn(client.dollarRate, 'findMany');
      try {
        expect((await words(onDefault, reads)).lines).toContainEqual({
          label: 'approvalFieldPriceTmt',
          from: '2100',
          to: '2310',
        });
        expect((await words(onOwn, reads)).lines).toContainEqual({
          label: 'approvalFieldPriceTmt',
          from: '3000',
          to: '3300',
        });
        expect(rateReads).toHaveBeenCalledTimes(1);
      } finally {
        rateReads.mockRestore();
      }
    } finally {
      await prisma.dollarRate.delete({ where: { id: own.id } });
    }
  });

  it('stays waiting when the rate changes in the middle of a recheck', async () => {
    await prisma.prices.update({
      where: { id: freePriceId },
      data: { price: '100', priceInTmt: '2000' },
    });
    const cards = [
      await made(ann, 'price.edit', priceId, 'amount', { price: '110' }),
      await made(ann, 'price.edit', freePriceId, 'amount', { price: '110' }),
    ];
    const handler = registry.getSuggestionHandler('price.edit')!;
    const real = handler.readLive;
    let changed = false;
    const spy = vi
      .spyOn(handler, 'readLive')
      .mockImplementation(async (...args) => {
        const live = await real.apply(handler, args);
        if (!changed) {
          changed = true;
          await prisma.dollarRate.update({
            where: { id: rateId },
            data: { rate: 21 },
          });
          await prisma.prices.updateMany({
            where: { id: { in: [priceId, freePriceId] } },
            data: { priceInTmt: '2100' },
          });
        }
        return live;
      });
    try {
      await engine.refreshSuggestions({
        id: { in: cards.map((card) => card.id) },
      });
    } finally {
      spy.mockRestore();
    }
    expect(changed).toBe(true);
    expect(await statusOf(cards[0].id)).toBe('WAITING');
    expect(await statusOf(cards[1].id)).toBe('WAITING');
  });

  it('checks sale prices and names, and saves them', async () => {
    expect(
      await suggest(ann, 'price.edit', priceId, 'salePriceTmt', '2500'),
    ).toMatchObject({ code: 'REFUSED', reason: 'salePriceInvalid' });
    expect(
      await suggest(ann, 'price.edit', priceId, 'name', '  '),
    ).toMatchObject({ code: 'REFUSED', reason: 'emptyField' });
    expect(
      await suggest(ann, 'price.edit', priceId, 'categoryId', otherCategoryId),
    ).toMatchObject({ ok: false });

    // Half price from no sale at all is a jump too.
    const sale = await made(ann, 'price.edit', priceId, 'salePriceTmt', '1000');
    const name = await made(
      ann,
      'price.edit',
      priceId,
      'name',
      `${RUN} new ${n}`,
    );
    expect(await approve(sale.id)).toMatchObject({ code: 'CONFIRM_REQUIRED' });
    expect(await approve(sale.id, true)).toMatchObject({ ok: true });
    expect(await approve(name.id)).toMatchObject({ ok: true });
    expect(await priceRow()).toMatchObject({
      salePriceTmt: '1000',
      name: `${RUN} new ${n}`,
    });
  });

  it('refuses corrections of the wrong kind instead of throwing', async () => {
    const amount = await made(ann, 'price.edit', priceId, 'amount', {
      price: '105',
    });
    const owner = await made(
      ann,
      'price.edit',
      freePriceId,
      'productId',
      productId,
    );

    for (const wrong of ['105', 105, '']) {
      // eslint-disable-next-line no-await-in-loop
      expect(
        await engine.correctSuggestion(amount.id, ann, wrong),
      ).toMatchObject({ code: 'REFUSED', reason: 'invalidPrice' });
    }
    expect(
      await engine.correctSuggestion(owner.id, ann, [productId]),
    ).toMatchObject({ code: 'REFUSED' });
    const name = await made(ann, 'price.edit', priceId, 'name', `${RUN} a`);
    expect(
      await engine.correctSuggestion(name.id, ann, { en: 'a' }),
    ).toMatchObject({ code: 'REFUSED', reason: 'emptyField' });
  });

  it('refuses a delete while an edit waits, and an edit while a delete waits', async () => {
    const edit = await made(ann, 'price.edit', priceId, 'name', `${RUN} x`);
    expect(
      await suggest(ann, 'price.delete', priceId, 'delete', true),
    ).toMatchObject({ code: 'INSIDE_WAITING' });
    await engine.withdrawSuggestion(edit.id, ann.id);

    await made(ann, 'price.delete', priceId, 'delete', true);
    expect(
      await suggest(bob, 'price.edit', priceId, 'isOutOfStock', true),
    ).toMatchObject({ code: 'DELETE_WAITING' });
    expect(
      await suggest(bob, 'product.stock', productId, 'stock', true),
    ).toMatchObject({ code: 'DELETE_WAITING' });
    expect(
      await suggest(bob, 'product.edit', productId, 'price', freePriceId),
    ).toMatchObject({ code: 'DELETE_WAITING' });
  });

  it('deletes a price once, unless it changed or is already gone', async () => {
    const changed = await made(ann, 'price.delete', priceId, 'delete', true);
    await prisma.prices.update({
      where: { id: priceId },
      data: { price: '90' },
    });
    expect(await approve(changed.id)).toMatchObject({ code: 'OUTDATED' });

    const card = await made(ann, 'price.delete', freePriceId, 'delete', true);
    const words = await registry
      .getSuggestionHandler('price.delete')!
      .describe(card);
    expect(words.warnings).toEqual(['approvalWarningDelete']);
    expect(words.lines[0]).toMatchObject({ to: null });
    expect(await approve(card.id)).toMatchObject({ ok: true });
    expect(
      await prisma.prices.findUnique({ where: { id: freePriceId } }),
    ).toBeNull();
    expect((await activity()).map((row) => row.action)).toEqual(['DELETE']);

    const gone = await made(ann, 'price.delete', priceId, 'delete', true);
    await prisma.prices.delete({ where: { id: priceId } });
    expect(await approve(gone.id)).toMatchObject({ code: 'ALREADY_DONE' });
  });

  it('treats a product stock and its prices stock as one thing', async () => {
    const card = await made(ann, 'product.stock', productId, 'stock', true);
    expect(
      await suggest(bob, 'price.edit', priceId, 'isOutOfStock', true),
    ).toMatchObject({ code: 'HELD_BY_OTHER' });
    expect((await productRow()).outOfStockAt).toBeNull();

    expect(await approve(card.id)).toMatchObject({ ok: true });
    expect((await productRow()).outOfStockAt).not.toBeNull();
    expect((await priceRow()).outOfStockAt).not.toBeNull();
    expect(await activity()).toHaveLength(1);

    const back = await made(ann, 'price.edit', priceId, 'isOutOfStock', false);
    expect(await approve(back.id)).toMatchObject({ ok: true });
    expect((await productRow()).outOfStockAt).toBeNull();
  });

  it('merges one language of a name or description, logged once', async () => {
    expect(
      await suggest(ann, 'product.edit', productId, 'name.en', ''),
    ).toMatchObject({ code: 'REFUSED', reason: 'englishNameRequired' });

    const name = await made(ann, 'product.edit', productId, 'name.ru', 'Новый');
    expect(await approve(name.id)).toMatchObject({ ok: true });
    expect(JSON.parse((await productRow()).name)).toEqual({
      en: `Phone ${n}`,
      ru: 'Новый',
    });
    let log = await activity();
    expect(log).toHaveLength(1);
    expect(log[0].meta).toMatchObject({
      changes: { name: { from: `Телефон ${n}`, to: 'Новый' } },
      suggestedBy: 'Ann',
    });

    await prisma.adminActivity.deleteMany({ where: { userId: boss.id } });
    const text = await made(
      ann,
      'product.description',
      productId,
      'description.tk',
      'Gowy',
    );
    expect(await approve(text.id)).toMatchObject({ ok: true });
    expect(JSON.parse((await productRow()).description!)).toEqual({
      tk: 'Gowy',
    });
    log = await activity();
    expect(log).toHaveLength(1);
    expect(log[0].meta).toMatchObject({ edited: ['description'] });
  });

  it('moves a product with its prices and changes the brand, one entry each', async () => {
    const move = await made(
      ann,
      'product.category',
      productId,
      'categoryId',
      otherCategoryId,
    );
    expect(move.scopeKeys).toEqual(
      expect.arrayContaining([
        `category:${categoryId}`,
        `category:${parentId}`,
        `category:${otherCategoryId}`,
      ]),
    );
    const words = await registry
      .getSuggestionHandler('product.category')!
      .describe(move);
    expect(words.lines[0]).toMatchObject({
      from: 'Phones > Android',
      to: 'Tablets',
    });
    expect(await approve(move.id)).toMatchObject({ ok: true });
    expect((await productRow()).categoryId).toBe(otherCategoryId);
    expect((await priceRow()).categoryId).toBe(otherCategoryId);
    expect((await activity()).map((row) => row.entity)).toEqual(['PRODUCT']);

    const brand = await made(
      ann,
      'product.edit',
      productId,
      'brandId',
      otherBrandId,
    );
    expect(brand.scopeKeys).toContain(`brand:${otherBrandId}`);
    expect(await approve(brand.id)).toMatchObject({ ok: true });
    expect((await productRow()).brandId).toBe(otherBrandId);
  });

  it('keeps a base price and variants saved together, sharing the owner lock', async () => {
    const group = `${RUN}-save-${n}`;
    const tags = await made(
      ann,
      'product.edit',
      productId,
      'tags',
      [`128GB [${freePriceId}]`],
      group,
    );
    const base = await made(
      ann,
      'product.edit',
      productId,
      'price',
      freePriceId,
      group,
    );
    expect(await statusOf(tags.id)).toBe('WAITING');
    expect(await locksOf(tags.id)).toContain(`price-owner:${freePriceId}`);
    expect(await locksOf(base.id)).toEqual([`product:${productId}:price`]);
    expect(
      await suggest(bob, 'price.edit', freePriceId, 'productId', productId),
    ).toMatchObject({ code: 'HELD_BY_OTHER' });

    const words = await registry
      .getSuggestionHandler('product.edit')!
      .describe(tags);
    expect(words.lines[0].to).toContain(`128GB, ${RUN} Spare ${n}`);
    expect(words.lines[0].to).not.toContain(freePriceId);

    // Half the price of the old base: asked about first.
    expect(await approve(base.id)).toMatchObject({ code: 'CONFIRM_REQUIRED' });
    expect(await approve(base.id, true)).toMatchObject({ ok: true });
    expect(await approve(tags.id)).toMatchObject({ ok: true });
    expect((await priceRow(freePriceId)).productId).toBe(productId);
    expect((await priceRow()).productId).toBeNull();
    expect((await activity()).map((row) => row.entity)).toEqual([
      'PRODUCT',
      'PRODUCT',
    ]);
  });

  it('keeps them when the same values are saved again', async () => {
    const save = async (group: string) => [
      await made(ann, 'product.edit', productId, 'price', freePriceId, group),
      await made(
        ann,
        'product.edit',
        productId,
        'tags',
        [`128GB [${freePriceId}]`],
        group,
      ),
    ];
    const [base, tags] = await save(`${RUN}-first-${n}`);
    const again = await save(`${RUN}-second-${n}`);
    expect(again.map((row) => row.id)).toEqual([base.id, tags.id]);
    expect(await statusOf(base.id)).toBe('WAITING');
    expect(await statusOf(tags.id)).toBe('WAITING');
  });

  it('asks "Are you sure?" when the shop price jumps past the typed figure', async () => {
    await prisma.prices.update({
      where: { id: priceId },
      data: { displayPriceTmt: null },
    });
    const card = await made(ann, 'price.edit', priceId, 'amount', {
      displayPriceTmt: '200',
    });
    const words = await registry
      .getSuggestionHandler('price.edit')!
      .describe(card);
    expect(words.warnings).toEqual(['approvalWarningBigChange']);
    expect(await approve(card.id)).toMatchObject({ code: 'CONFIRM_REQUIRED' });
  });

  it('asks "Are you sure?" when swapping the price moves what the shop shows', async () => {
    const handler = registry.getSuggestionHandler('product.edit')!;
    const swap = await made(
      ann,
      'product.edit',
      productId,
      'price',
      freePriceId,
    );
    expect((await handler.describe(swap)).warnings).toEqual([
      'approvalWarningBigChange',
    ]);
    expect(await approve(swap.id)).toMatchObject({ code: 'CONFIRM_REQUIRED' });
    expect((await productRow()).price).toBe(`[${priceId}]`);

    // Close enough to the old price, so nothing to ask.
    await prisma.prices.update({
      where: { id: freePriceId },
      data: { priceInTmt: '1800', displayPriceTmt: '1800' },
    });
    expect((await handler.describe(swap)).warnings).toEqual([]);
    expect(await approve(swap.id)).toMatchObject({ ok: true });

    const removed = await made(ann, 'product.edit', productId, 'price', null);
    expect((await handler.describe(removed)).warnings).toEqual([
      'approvalWarningNoPrice',
    ]);
    expect(await approve(removed.id)).toMatchObject({
      code: 'CONFIRM_REQUIRED',
    });
  });

  it('asks the same when a variant gets another price', async () => {
    await prisma.product.update({
      where: { id: productId },
      data: { tags: [`128GB [${priceId}]`] },
    });
    await prisma.prices.update({
      where: { id: freePriceId },
      data: { priceInTmt: '0', displayPriceTmt: null },
    });
    const card = await made(ann, 'product.edit', productId, 'tags', [
      `128 GB [${freePriceId}]`,
    ]);
    const words = await registry
      .getSuggestionHandler('product.edit')!
      .describe(card);
    expect(words.warnings).toEqual([
      'approvalWarningBigChange',
      'approvalWarningNearZero',
    ]);
    expect(await approve(card.id)).toMatchObject({ code: 'CONFIRM_REQUIRED' });
  });

  it('never shows the id of a deleted base price', async () => {
    const card = await made(
      ann,
      'product.edit',
      productId,
      'price',
      freePriceId,
    );
    await prisma.prices.delete({ where: { id: freePriceId } });
    const words = await registry
      .getSuggestionHandler('product.edit')!
      .describe(card);
    expect(words.lines[0].to).toBe('approvalItemGone');
  });

  it('refuses a price another product owns, when suggested and at approval', async () => {
    const connect = await made(
      ann,
      'price.edit',
      freePriceId,
      'productId',
      productId,
    );
    const other = await prisma.product.create({
      data: {
        name: JSON.stringify({ en: `Other ${n}` }),
        slug: `${RUN}-other-${n}`,
        brandId,
        categoryId,
      },
    });
    await prisma.prices.update({
      where: { id: freePriceId },
      data: { productId: other.id },
    });
    // The owner changed under the card.
    expect(await approve(connect.id)).toMatchObject({ code: 'OUTDATED' });
    expect(
      await suggest(ann, 'price.edit', freePriceId, 'productId', productId),
    ).toMatchObject({ code: 'REFUSED' });
    expect(
      await suggest(ann, 'product.edit', productId, 'price', freePriceId),
    ).toMatchObject({
      code: 'REFUSED',
      reason: 'priceTakenByAnotherProduct',
    });

    const disconnect = await made(
      ann,
      'price.edit',
      priceId,
      'productId',
      null,
    );
    expect(await approve(disconnect.id)).toMatchObject({ ok: true });
    expect((await priceRow()).productId).toBeNull();
    expect(await activity()).toHaveLength(1);
  });
});
