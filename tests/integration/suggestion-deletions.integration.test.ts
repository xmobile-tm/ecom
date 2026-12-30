import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type * as Engine from '@/lib/suggestions/engine';
import type * as Registry from '@/lib/suggestions/registry';

import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

const RUN = `sdel${Date.now()}`;
const revalidator = { revalidate: async () => {} };

describe('Delete and restore suggestions (integration)', () => {
  let prisma: PrismaClient;
  let engine: typeof Engine;
  let registry: typeof Registry;

  let ann: { id: string; name: string };
  let bob: { id: string; name: string };
  let boss: { id: string; name: string };

  let brandId: string;
  let topId: string;
  let subId: string;
  let otherId: string;
  let productId: string;
  let priceId: string;
  let freePriceId: string;
  let n = 0;

  const suggest = (
    author: typeof ann,
    action: string,
    itemId: string,
    field: string,
    newValue: unknown,
  ) =>
    engine.suggestChange({
      author,
      action,
      itemType: action.split('.')[0],
      itemId,
      field,
      newValue,
    });

  const made = async (...args: Parameters<typeof suggest>) => {
    const outcome = await suggest(...args);
    if (outcome.ok === false) {
      throw new Error(`refused: ${outcome.code} ${outcome.reason ?? ''}`);
    }
    return outcome.suggestion;
  };

  const deleteProductBy = (author = ann) =>
    suggest(author, 'product.delete', productId, 'delete', true);
  const deleteCategoryBy = (id = topId, author = ann) =>
    suggest(author, 'category.delete', id, 'delete', true);

  const approve = (id: string) =>
    engine.approveSuggestion(id, boss, { revalidator });
  const describeCard = async (id: string) => {
    const row = await prisma.suggestion.findUniqueOrThrow({ where: { id } });
    return registry.getSuggestionHandler(row.action)!.describe(row);
  };
  const productRow = () =>
    prisma.product.findUniqueOrThrow({ where: { id: productId } });
  const cartCount = () => prisma.cartItem.count({ where: { productId } });

  const category = async (name: string, predecessorId?: string) =>
    (
      await prisma.category.create({
        data: {
          name: JSON.stringify({ en: name }),
          slug: `${RUN}-${n}-${name}`,
          predecessorId,
        },
      })
    ).id;

  const price = async (name: string) =>
    (
      await prisma.prices.create({
        data: {
          name: `${RUN} ${name} ${n}`,
          price: '100',
          priceInTmt: '2000',
          categoryId: otherId,
        },
      })
    ).id;

  const banner = (data: {
    redirectProductId?: string;
    redirectCategoryId?: string;
  }) =>
    prisma.promoBanner.create({
      data: { ...data, imgUrls: { default: `${RUN}.jpg` } },
    });

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    engine = await import('@/lib/suggestions/engine');
    registry = await import('@/lib/suggestions/registry');

    const user = async (name: string, grade: 'ADMIN' | 'FREE') => {
      const row = await prisma.user.create({
        data: {
          email: `${RUN}-${name}@test.local`,
          name,
          password: 'placeholder',
          grade,
        },
      });
      return { id: row.id, name };
    };
    ann = await user('Ann', 'FREE');
    bob = await user('Bob', 'FREE');
    boss = await user('Boss', 'ADMIN');
    brandId = (await prisma.brand.create({ data: { name: `${RUN} Acme` } })).id;
  }, 180_000);

  const clean = async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.promoBanner.deleteMany({
      where: { imgUrls: { path: ['default'], equals: `${RUN}.jpg` } },
    });
    await prisma.product.deleteMany({ where: { slug: { startsWith: RUN } } });
    await prisma.prices.deleteMany({ where: { name: { startsWith: RUN } } });
    await prisma.category.deleteMany({ where: { slug: { startsWith: RUN } } });
  };

  beforeEach(async () => {
    await clean();
    n += 1;
    topId = await category('Phones');
    subId = await category('Android', topId);
    otherId = await category('Tablets');
    priceId = await price('Phone');
    freePriceId = await price('Spare');
    productId = (
      await prisma.product.create({
        data: {
          name: JSON.stringify({ en: `Phone ${n}` }),
          slug: `${RUN}-phone-${n}`,
          brandId,
          categoryId: subId,
          price: `[${priceId}]`,
          imgUrls: ['/media/a.jpg'],
          cartItems: { create: { userId: bob.id } },
        },
      })
    ).id;
    await prisma.prices.update({
      where: { id: priceId },
      data: { productId },
    });
  });

  afterAll(async () => {
    await clean().catch(() => {});
    await prisma.brand
      .deleteMany({ where: { name: { startsWith: RUN } } })
      .catch(() => {});
    await prisma.$disconnect();
    teardownIntegrationWorker();
  });

  it('refuses a delete while anything waits inside, at any depth', async () => {
    const inside: Parameters<typeof suggest>[] = [
      [bob, 'price.edit', priceId, 'name', `${RUN} new name`],
      [bob, 'product.images', productId, 'images', []],
      [bob, 'category.rename', subId, 'name.en', 'Droid'],
    ];
    for (const args of inside) {
      const card = await made(...args);
      for (const outcome of [
        await deleteCategoryBy(),
        await deleteCategoryBy(subId),
      ]) {
        expect(outcome).toMatchObject({ code: 'INSIDE_WAITING' });
      }
      await engine.withdrawSuggestion(card.id, bob.id);
    }
    await made(bob, 'category.create', `new-${crypto.randomUUID()}`, 'create', {
      name: JSON.stringify({ en: `${RUN} deeper ${n}` }),
      predecessorId: subId,
      popular: false,
    });
    expect(await deleteCategoryBy()).toMatchObject({ code: 'INSIDE_WAITING' });
  });

  it('refuses a delete for what an admin has since moved inside', async () => {
    // Suggested while the price belonged to nothing in the tree.
    const card = await made(bob, 'price.edit', freePriceId, 'name', 'Moved');
    await prisma.prices.update({
      where: { id: freePriceId },
      data: { productId },
    });
    expect(await deleteProductBy()).toMatchObject({ code: 'INSIDE_WAITING' });
    expect(await deleteCategoryBy()).toMatchObject({ code: 'INSIDE_WAITING' });
    await engine.withdrawSuggestion(card.id, bob.id);
    expect(await deleteCategoryBy()).toMatchObject({ ok: true });
  });

  it('accepts nothing under a waiting delete', async () => {
    await made(ann, 'category.delete', topId, 'delete', true);
    const refused: Parameters<typeof suggest>[] = [
      [bob, 'product.stock', productId, 'stock', true],
      [bob, 'price.edit', priceId, 'name', 'x'],
      [bob, 'category.rename', subId, 'name.en', 'x'],
      [bob, 'product.delete', productId, 'delete', true],
      [bob, 'category.delete', subId, 'delete', true],
    ];
    for (const args of refused) {
      expect(await suggest(...args)).toMatchObject({ code: 'DELETE_WAITING' });
    }
    expect(await deleteCategoryBy(topId, bob)).toMatchObject({
      code: 'HELD_BY_OTHER',
    });
  });

  it('refuses a category delete while a product delete inside waits', async () => {
    await made(ann, 'product.delete', productId, 'delete', true);
    expect(await deleteCategoryBy()).toMatchObject({ code: 'INSIDE_WAITING' });
  });

  it('lets an expired delete or an expired row inside block nothing', async () => {
    const expire = (id: string) =>
      prisma.suggestion.update({
        where: { id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
    const old = await made(ann, 'category.delete', topId, 'delete', true);
    await expire(old.id);
    const edit = await made(bob, 'product.stock', productId, 'stock', true);
    await expire(edit.id);
    expect(await deleteCategoryBy()).toMatchObject({ ok: true });
  });

  it('refuses a delete an active banner leads to, then and at approval', async () => {
    const first = await banner({ redirectProductId: productId });
    expect(await deleteProductBy()).toMatchObject({
      code: 'REFUSED',
      reason: 'productHasActiveBanner',
    });
    expect(await deleteCategoryBy()).toMatchObject({
      code: 'REFUSED',
      reason: 'categoryHasActiveBanner',
    });
    await prisma.promoBanner.delete({ where: { id: first.id } });

    const card = await made(ann, 'category.delete', topId, 'delete', true);
    await banner({ redirectCategoryId: subId });
    expect(await approve(card.id)).toMatchObject({
      code: 'APPLY_REFUSED',
      reason: 'categoryHasActiveBanner',
    });
    expect((await productRow()).deletedAt).toBeNull();
  });

  it('outdates a delete whose contents changed, but not for cart lines', async () => {
    const card = await made(ann, 'category.delete', topId, 'delete', true);
    await category('Added', subId);
    expect(await approve(card.id)).toMatchObject({ code: 'OUTDATED' });
    expect((await productRow()).deletedAt).toBeNull();

    const product = await made(
      ann,
      'product.delete',
      productId,
      'delete',
      true,
    );
    await prisma.cartItem.deleteMany({ where: { productId } });
    await prisma.product.update({
      where: { id: productId },
      data: { imgUrls: ['/media/b.jpg'] },
    });
    expect(await approve(product.id)).toMatchObject({ code: 'OUTDATED' });
  });

  it('makes a new card when a delete is asked for again after a change', async () => {
    const first = await made(ann, 'category.delete', topId, 'delete', true);
    const same = await made(ann, 'category.delete', topId, 'delete', true);
    expect(same.id).toBe(first.id);
    await category('Added', subId);

    const again = await made(ann, 'category.delete', topId, 'delete', true);
    expect(again.id).not.toBe(first.id);
    expect(await approve(first.id)).toMatchObject({ code: 'NOT_WAITING' });
    expect(await approve(again.id)).toMatchObject({ ok: true });
  });

  it('is already done when an admin deleted it first', async () => {
    const card = await made(ann, 'product.delete', productId, 'delete', true);
    await prisma.product.update({
      where: { id: productId },
      data: { deletedAt: new Date() },
    });
    expect(await approve(card.id)).toMatchObject({ code: 'ALREADY_DONE' });
  });

  it('says what a category delete takes, then deletes it and empties carts', async () => {
    const card = await made(ann, 'category.delete', topId, 'delete', true);
    expect(await engine.approveSuggestions([card.id], boss, { revalidator }))
      // Deletions are decided one by one.
      .toMatchObject([{ outcome: { code: 'ONE_BY_ONE' } }]);
    const words = await describeCard(card.id);
    expect(words.warnings).toEqual(['approvalWarningDeleteCategory']);
    expect(words.lines.map((line) => line.from)).toEqual([
      'Phones',
      '1: Phones > Android',
      `1: Phone ${n}`,
      '1',
    ]);
    expect((await productRow()).deletedAt).toBeNull();

    expect(await approve(card.id)).toMatchObject({ ok: true });
    expect((await productRow()).deletedAt).not.toBeNull();
    expect(await cartCount()).toBe(0);
    expect(
      await prisma.category.count({
        where: { id: { in: [topId, subId] }, deletedAt: null },
      }),
    ).toBe(0);
    // Names survive the delete on the history card.
    expect((await describeCard(card.id)).lines.map((l) => l.from)).toEqual([
      'Phones',
      '1: Phones > Android',
      `1: Phone ${n}`,
    ]);
  });

  it('deletes a product only on approval', async () => {
    const card = await made(ann, 'product.delete', productId, 'delete', true);
    expect((await describeCard(card.id)).lines.map((l) => l.from)).toEqual([
      `Phone ${n}`,
      'Phones > Android',
      `${RUN} Acme`,
      '1',
    ]);
    expect(await cartCount()).toBe(1);
    expect(await approve(card.id)).toMatchObject({ ok: true });
    expect((await productRow()).deletedAt).not.toBeNull();
    expect(await cartCount()).toBe(0);
  });

  const softDelete = () =>
    prisma.product.update({
      where: { id: productId },
      data: { deletedAt: new Date() },
    });
  const restore = (categoryId: string) =>
    suggest(ann, 'product.restore', productId, 'restore', {
      categoryId,
      brandId,
    });

  it('restores a product on approval, into another category too', async () => {
    expect(await restore(subId)).toMatchObject({ code: 'NOTHING_TO_SUGGEST' });
    await softDelete();
    const card = await made(ann, 'product.restore', productId, 'restore', {
      categoryId: otherId,
      brandId,
    });
    expect((await describeCard(card.id)).lines).toEqual([
      {
        label: 'approvalFieldState',
        from: 'approvalItemGone',
        to: 'approvalRestored',
      },
      {
        label: 'approvalFieldCategory',
        from: 'Phones > Android',
        to: 'Tablets',
      },
      {
        label: 'approvalFieldBrand',
        from: `${RUN} Acme`,
        to: `${RUN} Acme`,
      },
    ]);
    expect((await productRow()).deletedAt).not.toBeNull();
    // Its new category can't be deleted while it is on its way there.
    expect(await deleteCategoryBy(otherId, bob)).toMatchObject({
      code: 'INSIDE_WAITING',
    });
    expect(await approve(card.id)).toMatchObject({ ok: true });
    expect(await productRow()).toMatchObject({
      deletedAt: null,
      categoryId: otherId,
    });
  });

  it('refuses a restore into a category that is gone or being deleted', async () => {
    await softDelete();
    await made(bob, 'category.delete', otherId, 'delete', true);
    expect(await restore(otherId)).toMatchObject({ code: 'DELETE_WAITING' });
    await prisma.category.update({
      where: { id: subId },
      data: { deletedAt: new Date() },
    });
    expect(await restore(subId)).toMatchObject({
      code: 'REFUSED',
      reason: 'Category not found',
    });
  });
});
