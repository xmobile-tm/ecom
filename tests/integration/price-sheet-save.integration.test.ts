import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks } from 'node-mocks-http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { baseOf } from '@/lib/priceSheetSave';
import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

const PREFIX = 'price-sheet-save-test ';
const LAST_CHECKED = new Date('2026-01-01T00:00:00Z');

describe('POST /api/prices/sheet (integration)', () => {
  let prisma: PrismaClient;
  let rate: { id: number; rate: number };
  let createdRateId: number | undefined;
  let categoryId: string;
  let productId: string;
  const userIds: string[] = [];
  let adminToken: string;
  let adminUserId: string;
  let freeToken: string;

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();

    const existing = await prisma.dollarRate.findFirst({
      where: { currency: 'TMT', isDefault: true },
    });
    if (existing == null) {
      const created = await prisma.dollarRate.create({
        data: {
          name: `${PREFIX}rate`,
          rate: 20,
          currency: 'TMT',
          isDefault: true,
        },
      });
      createdRateId = created.id;
      rate = created;
    } else {
      rate = existing;
    }

    const category = await prisma.category.create({
      data: {
        slug: `price-sheet-save-cat-${Date.now()}`,
        name: JSON.stringify({ en: `${PREFIX}category` }),
      },
    });
    categoryId = category.id;

    const product = await prisma.product.create({
      data: {
        slug: `price-sheet-save-prod-${Date.now()}`,
        name: JSON.stringify({ en: `${PREFIX}product` }),
        categoryId,
        imgUrls: [],
        tags: [],
        videoUrls: [],
      },
    });
    productId = product.id;

    const admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    const free = await createStaffPrincipal(prisma, UserRole.FREE);
    userIds.push(admin.userId, free.userId);
    adminUserId = admin.userId;
    adminToken = admin.accessToken;
    freeToken = free.accessToken;
  });

  afterAll(async () => {
    await prisma.adminActivity.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.prices.deleteMany({ where: { name: { startsWith: PREFIX } } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    if (createdRateId != null) {
      await prisma.dollarRate.delete({ where: { id: createdRateId } });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
    resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  const seedPrice = (
    suffix: string,
    overrides: Partial<{
      price: string;
      priceInTmt: string;
      displayPriceTmt: string | null;
      salePriceTmt: string | null;
      productId: string | null;
      outOfStockAt: Date | null;
    }> = {},
  ) =>
    prisma.prices.create({
      data: {
        name: `${PREFIX}${suffix}`,
        price: '100',
        priceInTmt: '2000',
        displayPriceTmt: '2000',
        dollarRateId: rate.id,
        categoryId,
        priceCheckedAt: LAST_CHECKED,
        ...overrides,
      },
    });

  const request = async (method: string, token: string, body?: unknown) => {
    const handler = (await import('@/pages/api/prices/sheet.page')).default;
    const { req, res } = createMocks({
      method: method as any,
      url: '/api/prices/sheet',
      headers: { authorization: `Bearer ${token}` },
      body: body as Record<string, unknown>,
    });
    await handler(req as any, res as any);
    return { status: res._getStatusCode(), body: res._getJSONData() };
  };

  it('rejects non-POST with 405 and customer accounts with 401', async () => {
    const wrongMethod = await request('GET', adminToken);
    expect(wrongMethod.status).toBe(405);

    const customer = await request('POST', freeToken, { edits: [] });
    expect(customer.status).toBe(401);
  });

  it('rejects unknown patch keys such as productId', async () => {
    const row = await seedPrice('strict');
    const { status } = await request('POST', adminToken, {
      edits: [
        {
          id: row.id,
          base: baseOf(row),
          patch: { price: '110', productId },
        },
      ],
    });
    expect(status).toBe(400);
  });

  it('saves edits, returns rows with product, and logs activity', async () => {
    const row = await seedPrice('save-ok', { productId });

    const { status, body } = await request('POST', adminToken, {
      edits: [
        {
          id: row.id,
          base: baseOf(row),
          patch: {
            price: '125',
            priceInTmt: '2500',
            displayPriceTmt: '2500',
            salePriceTmt: '2200',
          },
        },
      ],
    });

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.conflicts).toEqual([]);
    expect(body.data.missing).toEqual([]);
    expect(body.data.saleInvalid).toEqual([]);
    expect(body.data.choiceGone).toEqual([]);
    expect(body.data.saved).toHaveLength(1);
    expect(body.data.saved[0].price).toBe('125');
    expect(body.data.saved[0].salePriceTmt).toBe('2200');
    expect(body.data.saved[0].product).toEqual({
      id: productId,
      name: JSON.stringify({ en: `${PREFIX}product` }),
    });

    const stored = await prisma.prices.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(stored.price).toBe('125');
    expect(stored.priceInTmt).toBe('2500');
    expect(stored.salePriceTmt).toBe('2200');
    expect(stored.priceCheckedAt.getTime()).toBeGreaterThan(
      LAST_CHECKED.getTime(),
    );

    const activity = await prisma.adminActivity.findFirst({
      where: { entityId: row.id, userId: adminUserId },
      orderBy: { createdAt: 'desc' },
    });
    expect(activity?.meta).toMatchObject({ via: 'price-sheet' });
  });

  it('makes a resend after a lost reply a harmless no-op', async () => {
    const row = await seedPrice('resend');
    const payload = {
      edits: [
        {
          id: row.id,
          base: baseOf(row),
          patch: { price: '115', priceInTmt: '2300', displayPriceTmt: '2300' },
        },
      ],
    };

    const first = await request('POST', adminToken, payload);
    expect(first.status).toBe(200);
    const afterFirst = await prisma.prices.findUniqueOrThrow({
      where: { id: row.id },
    });

    const second = await request('POST', adminToken, payload);
    expect(second.status).toBe(200);
    expect(second.body.data.conflicts).toEqual([]);
    expect(second.body.data.saved).toHaveLength(1);
    expect(second.body.data.saved[0].id).toBe(row.id);

    const afterSecond = await prisma.prices.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(afterSecond.updatedAt.getTime()).toBe(
      afterFirst.updatedAt.getTime(),
    );
  });

  it('handles partial success across saved, conflicts, missing, saleInvalid', async () => {
    const good = await seedPrice('partial-good');
    const conflicted = await seedPrice('partial-conflict', { productId });
    const badSale = await seedPrice('partial-sale');

    const conflictBase = baseOf(conflicted);
    await prisma.prices.update({
      where: { id: conflicted.id },
      data: { price: '108', priceInTmt: '2160', displayPriceTmt: '2160' },
    });

    const { status, body } = await request('POST', adminToken, {
      edits: [
        {
          id: good.id,
          base: baseOf(good),
          patch: { price: '140', priceInTmt: '2800', displayPriceTmt: '2800' },
        },
        {
          id: conflicted.id,
          base: conflictBase,
          patch: { price: '120', priceInTmt: '2400', displayPriceTmt: '2400' },
        },
        {
          id: 'no-such-price-id',
          base: baseOf(good),
          patch: { name: `${PREFIX}ghost` },
        },
        {
          id: badSale.id,
          base: baseOf(badSale),
          patch: { salePriceTmt: '2500' },
        },
      ],
    });

    expect(status).toBe(200);
    expect(body.data.saved.map((r: { id: string }) => r.id)).toEqual([good.id]);
    expect(body.data.missing).toEqual(['no-such-price-id']);
    expect(body.data.saleInvalid).toEqual([badSale.id]);
    expect(body.data.conflicts).toHaveLength(1);
    expect(body.data.conflicts[0].id).toBe(conflicted.id);
    expect(body.data.conflicts[0].price).toBe('108');
    expect(body.data.conflicts[0].product).toEqual({
      id: productId,
      name: JSON.stringify({ en: `${PREFIX}product` }),
    });

    const storedGood = await prisma.prices.findUniqueOrThrow({
      where: { id: good.id },
    });
    expect(storedGood.price).toBe('140');

    const storedConflict = await prisma.prices.findUniqueOrThrow({
      where: { id: conflicted.id },
    });
    expect(storedConflict.price).toBe('108');

    const storedBadSale = await prisma.prices.findUniqueOrThrow({
      where: { id: badSale.id },
    });
    expect(storedBadSale.salePriceTmt).toBeNull();
  });

  it('allows non-overlapping group edits without conflict', async () => {
    const row = await seedPrice('non-overlap');
    const staleBase = baseOf(row);

    // Another admin renames the row while this edit only updates money.
    await prisma.prices.update({
      where: { id: row.id },
      data: { name: `${PREFIX}non-overlap-renamed` },
    });

    const { status, body } = await request('POST', adminToken, {
      edits: [
        {
          id: row.id,
          base: staleBase,
          patch: { price: '150', priceInTmt: '3000', displayPriceTmt: '3000' },
        },
      ],
    });

    expect(status).toBe(200);
    expect(body.data.conflicts).toEqual([]);
    expect(body.data.saved).toHaveLength(1);
    expect(body.data.saved[0].name).toBe(`${PREFIX}non-overlap-renamed`);
    expect(body.data.saved[0].price).toBe('150');
  });

  it('reports choiceGone for deleted category or missing rate and conflicts on stale rate', async () => {
    const goneCatRow = await seedPrice('gone-cat');
    const goneRateRow = await seedPrice('gone-rate');
    const staleRateRow = await seedPrice('stale-rate');
    const goodRow = await seedPrice('good-rate');

    const deletedCat = await prisma.category.create({
      data: {
        slug: `price-sheet-deleted-cat-${Date.now()}`,
        name: JSON.stringify({ en: `${PREFIX}deleted-cat` }),
        deletedAt: new Date(),
      },
    });

    try {
      const { status, body } = await request('POST', adminToken, {
        edits: [
          {
            id: goneCatRow.id,
            base: baseOf(goneCatRow),
            patch: { categoryId: deletedCat.id },
          },
          {
            id: goneRateRow.id,
            base: baseOf(goneRateRow),
            patch: { dollarRateId: 999999 },
          },
          {
            id: staleRateRow.id,
            base: baseOf(staleRateRow),
            patch: { price: '110', priceInTmt: '2090' },
            rate: rate.rate + 1,
          },
          {
            id: goodRow.id,
            base: baseOf(goodRow),
            patch: {
              price: '110',
              priceInTmt: String(Math.ceil(110 * rate.rate)),
            },
            rate: rate.rate,
          },
        ],
      });

      expect(status).toBe(200);
      expect(body.data.choiceGone).toEqual([goneCatRow.id, goneRateRow.id]);
      expect(body.data.conflicts.map((r: { id: string }) => r.id)).toEqual([
        staleRateRow.id,
      ]);
      expect(body.data.saved.map((r: { id: string }) => r.id)).toEqual([
        goodRow.id,
      ]);
    } finally {
      await prisma.category.delete({ where: { id: deletedCat.id } });
    }
  });

  it('toggles out-of-stock state on the price row', async () => {
    const row = await seedPrice('stock');

    const first = await request('POST', adminToken, {
      edits: [{ id: row.id, base: baseOf(row), patch: { isOutOfStock: true } }],
    });
    expect(first.status).toBe(200);
    expect(first.body.data.saved[0].outOfStockAt).not.toBeNull();

    const updated = await prisma.prices.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(updated.outOfStockAt).not.toBeNull();

    const second = await request('POST', adminToken, {
      edits: [
        { id: row.id, base: baseOf(updated), patch: { isOutOfStock: false } },
      ],
    });
    expect(second.status).toBe(200);
    expect(second.body.data.saved[0].outOfStockAt).toBeNull();
  });
});
