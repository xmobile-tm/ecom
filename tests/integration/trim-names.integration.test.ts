import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

describe('Names are saved trimmed (integration)', () => {
  let prisma: PrismaClient;
  let brands: typeof import('@/lib/brandWrites');
  let categories: typeof import('@/lib/categoryWrites');
  let products: typeof import('@/lib/productWrites');
  let priceWrites: typeof import('@/lib/priceWrites');
  let rates: typeof import('@/lib/dollarRateService');

  const actor = { userId: undefined as string | undefined };
  const res = { revalidate: async () => {} };

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    resetPrismaGlobalSingleton();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    brands = await import('@/lib/brandWrites');
    categories = await import('@/lib/categoryWrites');
    products = await import('@/lib/productWrites');
    priceWrites = await import('@/lib/priceWrites');
    rates = await import('@/lib/dollarRateService');
  }, 180_000);

  afterAll(async () => {
    await prisma.$disconnect();
    teardownIntegrationWorker();
  });

  it('trims brand names and finds duplicates despite spaces', async () => {
    const created = await brands.createBrand(actor, '  TrimBrand ');
    expect(created.data?.name).toBe('TrimBrand');

    const blank = await brands.createBrand(actor, '   ');
    expect(blank).toMatchObject({ success: false, status: 400 });

    // A row from before names were trimmed.
    const old = await prisma.brand.create({ data: { name: ' TrimOld ' } });
    const again = await brands.createBrand(actor, 'TrimOld');
    expect(again.message).toBe(brands.BRAND_EXISTS);

    const taken = await brands.renameBrand(
      actor,
      created.data!.id,
      'TrimOld  ',
      res,
    );
    expect(taken.message).toBe(brands.BRAND_EXISTS);

    const renamed = await brands.renameBrand(actor, old.id, ' TrimOld ', res);
    expect(renamed.data?.name).toBe('TrimOld');
  });

  it('trims category and product names and keeps their addresses', async () => {
    const category = await categories.createCategory(
      actor,
      { name: '{"en":" Trim Cases ","ru":" Чехлы "}' },
      res,
    );
    expect(category.data).toMatchObject({
      name: '{"en":"Trim Cases","ru":"Чехлы"}',
      slug: 'trim-cases',
    });
    const categoryId = category.data!.id;
    const blankCategory = await categories.createCategory(
      actor,
      { name: '{"en":"   "}' },
      res,
    );
    expect(blankCategory.message).toBe('englishNameRequired');

    const brand = await brands.createBrand(actor, 'TrimMaker');
    const product = await products.createProduct(
      actor,
      {
        name: '{"en":"  Trim Pencil","ru":"Карандаш "}',
        categoryId,
        brandId: brand.data!.id,
        tags: [],
        videoUrls: [],
        imgUrls: [],
        price: null,
        isOutOfStock: false,
        isRecommended: false,
      },
      res,
    );
    expect(product.data).toMatchObject({
      name: '{"en":"Trim Pencil","ru":"Карандаш"}',
      slug: 'trim-pencil',
    });
    const productId = product.data!.id;

    const blankEdit = await products.editProduct(
      actor,
      productId,
      { name: '{"en":"  ","ru":"Карандаш"}' },
      res,
    );
    expect(blankEdit.message).toBe('englishNameRequired');
    const blankRename = await categories.editCategory(
      actor,
      categoryId,
      { name: '{"en":"  "}' },
      res,
    );
    expect(blankRename.message).toBe('englishNameRequired');

    const edited = await products.editProduct(
      actor,
      productId,
      { name: '{"en":" Trim Pencil Pro "}' },
      res,
    );
    expect(edited.data).toMatchObject({
      name: '{"en":"Trim Pencil Pro"}',
      slug: 'trim-pencil',
    });
    const renamed = await categories.editCategory(
      actor,
      categoryId,
      { name: '{"en":" Trim Covers "}' },
      res,
    );
    expect(renamed.data).toMatchObject({
      name: '{"en":"Trim Covers"}',
      slug: 'trim-cases',
    });
  });

  it('trims price names and refuses one of only spaces', async () => {
    const body = { price: '10', priceInTmt: '195' };
    const blank = await priceWrites.createPrice(
      undefined,
      { ...body, name: '   ' },
      res,
    );
    expect(blank.status).toBe(400);

    const created = await priceWrites.createPrice(
      undefined,
      { ...body, name: '  Trim Price ' },
      res,
    );
    const price = created.body.data as { id: string; name: string };
    expect(price.name).toBe('Trim Price');

    const blankEdit = await priceWrites.updatePrices(
      undefined,
      [{ id: price.id, name: ' ' }],
      res,
    );
    expect(blankEdit.body.message).toBe('emptyField');
    await priceWrites.updatePrices(
      undefined,
      [{ id: price.id, name: ' Trim Price Pro ' }],
      res,
    );
    const after = await prisma.prices.findUnique({ where: { id: price.id } });
    expect(after?.name).toBe('Trim Price Pro');
  });

  it('finds rate names despite stored outer spaces', async () => {
    const old = await prisma.dollarRate.create({
      data: { name: ' TrimRate ', rate: 20, currency: 'TMT' },
    });
    await expect(
      rates.createRate(prisma, { name: 'TrimRate', rate: 20 }),
    ).rejects.toMatchObject({ status: 409 });

    const twin = await prisma.dollarRate.create({
      data: { name: 'TrimRate', rate: 20, currency: 'TMT' },
    });
    // Sending the stored name back is no rename.
    const updated = await rates.updateRate(prisma, {
      id: old.id,
      rate: 21,
      name: ' TrimRate ',
    });
    expect(updated.rate.name).toBe(' TrimRate ');
    await expect(
      rates.renameRate(prisma, { id: old.id, name: 'TrimRate' }),
    ).rejects.toMatchObject({ status: 409 });

    await prisma.dollarRate.deleteMany({
      where: { id: { in: [old.id, twin.id] } },
    });
  });
});
