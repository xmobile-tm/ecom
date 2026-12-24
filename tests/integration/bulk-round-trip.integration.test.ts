import { PrismaClient, UserRole } from '@prisma/client';
import type { NextApiRequest, NextApiResponse } from 'next';
import { createMocks } from 'node-mocks-http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildWorkbookBlob, parseWorkbook } from '@/pages/admin/bulkEdit/lib';
import type {
  BulkImportBody,
  BulkPreviewResult,
} from '@/pages/api/product/bulk.page';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

const PREFIX = 'bulk-trip-test ';

describe('bulk edit round trip (integration)', () => {
  let prisma: PrismaClient;
  let staffUserId: string;
  let accessToken: string;
  let createdRateId: number | undefined;
  let productId: string;
  let basePriceId: string;
  const priceIds: string[] = [];
  const categoryIds: string[] = [];
  const colorIds: string[] = [];
  const brandIds: string[] = [];

  const call = async (method: 'GET' | 'POST', body?: object) => {
    const handler = (await import('@/pages/api/product/bulk.page')).default;
    const { req, res } = createMocks({
      method,
      url: '/api/product/bulk',
      headers: { authorization: `Bearer ${accessToken}` },
      body: body as Record<string, unknown> | undefined,
    });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    expect(res._getStatusCode()).toBe(200);
    return res._getJSONData().data;
  };

  // What the admin's browser does: build the sheet and read it back. Only this
  // file's rows are uploaded: the database is shared with the other test files,
  // and their rows are not what is under test.
  const download = async (): Promise<BulkImportBody> => {
    const blob = await buildWorkbookBlob(await call('GET'));
    const sheet = await parseWorkbook(
      new File([await blob.arrayBuffer()], 'x.xlsx'),
    );
    const own = await prisma.product.findMany({
      where: { slug: { startsWith: 'bulk-trip-' } },
      select: { id: true },
    });
    const productIds = new Set(own.map((product) => product.id));
    return {
      ...sheet,
      products: sheet.products.filter((row) => productIds.has(row.id ?? '')),
      variants: sheet.variants.filter((row) =>
        row.productId
          ? productIds.has(row.productId)
          : priceIds.includes(row.priceId ?? ''),
      ),
    };
  };

  const storedPrices = () =>
    prisma.prices.findMany({
      where: { id: { in: priceIds } },
      orderBy: { id: 'asc' },
    });

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    let rate = await prisma.dollarRate.findFirst({
      where: { currency: 'TMT' },
    });
    if (rate == null) {
      rate = await prisma.dollarRate.create({
        data: { name: `${PREFIX}rate`, rate: 19.5, currency: 'TMT' },
      });
      createdRateId = rate.id;
    }
    const staff = await createStaffPrincipal(prisma, UserRole.SUPERUSER);
    staffUserId = staff.userId;
    accessToken = staff.accessToken;

    const category = async (slug: string, deletedAt: Date | null = null) => {
      const created = await prisma.category.create({
        data: {
          slug: `bulk-trip-${slug}`,
          name: JSON.stringify({ en: `${PREFIX}${slug}` }),
          deletedAt,
        },
      });
      categoryIds.push(created.id);
      return created.id;
    };
    const live = await category('live');
    const dead = await category('dead', new Date());

    const brand = async (name: string) => {
      const created = await prisma.brand.create({ data: { name } });
      brandIds.push(created.id);
      return created.id;
    };
    const brandId = await brand(`${PREFIX}brand `);
    const otherBrandId = await brand(`${PREFIX}other`);

    const color = async (name: string, hex: string, owner: string) => {
      const created = await prisma.color.create({
        data: { name, hex, brandId: owner },
      });
      colorIds.push(created.id);
      return created.id;
    };
    const snow = await color('Snow White ', '#fffafa', brandId);
    const black = await color('Black', '#000000', brandId);
    await color('Black', '#000000', otherBrandId);
    const deletedColor = '00000000-0000-4000-8000-000000000000';

    const price = async (
      name: string,
      usd: string,
      tmt: string,
      display: string | null,
      categoryId: string | null = live,
    ) => {
      const created = await prisma.prices.create({
        data: {
          name: `${PREFIX}${name}`,
          price: usd,
          priceInTmt: tmt,
          displayPriceTmt: display,
          categoryId,
        },
      });
      priceIds.push(created.id);
      return created.id;
    };
    const derived = String(Math.ceil(Number((11.5 * rate.rate).toFixed(6))));
    basePriceId = await price('base', '11.5', '218.5', '220');
    const snowPrice = await price('snow', '11.5', derived, '1', dead);
    const blackPrice = await price('black', '365.', '365.', '370');
    const goneColorPrice = await price('gone', '10', '1', null);
    await price(' pool   stray ', '11.5', derived, '1000', dead);
    await price('pool typed', '12', '250', '260', null);

    ({ id: productId } = await prisma.product.create({
      data: {
        slug: 'bulk-trip-product',
        name: JSON.stringify({ en: `${PREFIX}product ` }),
        categoryId: live,
        brandId,
        price: `[${basePriceId}]`,
        videoUrls: ['https://example.com/a '],
        tags: [
          `64gb [${snowPrice}]{${snow}}`,
          `128gb [${blackPrice}]{${black}}`,
          `256gb [${goneColorPrice}]{${deletedColor}}`,
        ],
      },
    }));
    await prisma.product.create({
      data: {
        slug: 'bulk-trip-orphan',
        name: JSON.stringify({ en: `${PREFIX}orphan` }),
        categoryId: dead,
        tags: [],
      },
    });
  });

  afterAll(async () => {
    await prisma.product.deleteMany({
      where: { slug: { startsWith: 'bulk-trip-' } },
    });
    await prisma.prices.deleteMany({ where: { id: { in: priceIds } } });
    await prisma.color.deleteMany({ where: { id: { in: colorIds } } });
    await prisma.brand.deleteMany({ where: { id: { in: brandIds } } });
    await prisma.category.deleteMany({ where: { id: { in: categoryIds } } });
    if (createdRateId != null) {
      await prisma.dollarRate.delete({ where: { id: createdRateId } });
    }
    await prisma.user.deleteMany({ where: { id: staffUserId } });
    await prisma.$disconnect();
    resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  it('finds nothing to change in an untouched file', async () => {
    const sheet = await download();

    const preview: BulkPreviewResult = await call('POST', {
      ...sheet,
      dryRun: true,
    });

    expect(preview).toEqual({
      changes: [],
      newPrices: [],
      updatedPrices: [],
      errors: [],
    });
  });

  it('leaves prices and categories alone when only the stock flag changes', async () => {
    const sheet = await download();
    sheet.products.find((row) => row.id === productId)!.outOfStock = 'TRUE';
    const before = await storedPrices();

    const result = await call('POST', { ...sheet, dryRun: false });

    expect(result).toEqual({
      updatedCount: 1,
      createdPriceCount: 0,
      updatedPriceCount: 0,
      errors: [],
    });
    expect(await storedPrices()).toEqual(before);
    const product = await prisma.product.findUniqueOrThrow({
      where: { id: productId },
    });
    expect(product.outOfStockAt).not.toBeNull();
    expect(product.price).toBe(`[${basePriceId}]`);
  });

  it('adds a variant to a product that still tags a deleted colour', async () => {
    const sheet = await download();
    sheet.variants.push({
      row: 999,
      priceId: '',
      productId,
      spec: '512gb',
      priceUsd: '20',
      color: 'snow white',
      categorySlug: 'bulk-trip-live',
    });

    const result = await call('POST', { ...sheet, dryRun: false });

    expect(result).toMatchObject({ updatedCount: 1, errors: [] });
    const product = await prisma.product.findUniqueOrThrow({
      where: { id: productId },
    });
    expect(product.tags).toHaveLength(4);
    priceIds.push(...product.tags[3].match(/\[([^\]]+)\]/)!.slice(1));
  });
});
