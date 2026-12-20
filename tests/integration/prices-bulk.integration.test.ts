import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks } from 'node-mocks-http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

const PREFIX = 'prices-bulk-test ';
const LAST_CHECKED = new Date('2026-01-01T00:00:00Z');

describe('POST /api/prices/bulk (integration)', () => {
  let prisma: PrismaClient;
  let rate: { id: number; rate: number };
  let createdRateId: number | undefined;
  const userIds: string[] = [];
  let adminToken: string;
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
          rate: 19.5,
          currency: 'TMT',
          isDefault: true,
        },
      });
      createdRateId = created.id;
      rate = created;
    } else {
      rate = existing;
    }
    const admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    const free = await createStaffPrincipal(prisma, UserRole.FREE);
    userIds.push(admin.userId, free.userId);
    adminToken = admin.accessToken;
    freeToken = free.accessToken;
  });

  afterAll(async () => {
    await prisma.prices.deleteMany({ where: { name: { startsWith: PREFIX } } });
    if (createdRateId != null) {
      await prisma.dollarRate.delete({ where: { id: createdRateId } });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
    resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  const seedPrice = (name: string) =>
    prisma.prices.create({
      data: {
        name: `${PREFIX}${name}`,
        price: '100',
        priceInTmt: String(Math.ceil(100 * rate.rate)),
        dollarRateId: rate.id,
        priceCheckedAt: LAST_CHECKED,
      },
    });

  const post = async (token: string, body: unknown) => {
    const handler = (await import('@/pages/api/prices/bulk.page')).default;
    const { req, res } = createMocks({
      method: 'POST',
      url: '/api/prices/bulk',
      headers: { authorization: `Bearer ${token}` },
      body: body as Record<string, unknown>,
    });
    await handler(req as any, res as any);
    return { status: res._getStatusCode(), body: res._getJSONData() };
  };

  it('refuses a customer account', async () => {
    const { status } = await post(freeToken, { dryRun: true, rows: [] });
    expect(status).toBe(401);
  });

  it('lets an admin preview a change without writing it', async () => {
    const price = await seedPrice('preview');
    const { status, body } = await post(adminToken, {
      dryRun: true,
      rows: [{ row: 3, id: price.id, usd: '110', tmt: '' }],
    });

    expect(status).toBe(200);
    expect(body.data.errors).toEqual([]);
    expect(body.data.changes).toHaveLength(1);
    expect(body.data.changes[0].to).toEqual({
      usd: '110',
      tmt: String(Math.ceil(110 * rate.rate)),
    });
    expect(body.data.changes[0]).not.toHaveProperty('data');
    const stored = await prisma.prices.findUniqueOrThrow({
      where: { id: price.id },
    });
    expect(stored.price).toBe('100');
  });

  it('applies a previewed change and marks the price checked', async () => {
    const price = await seedPrice('apply');
    const rows = [{ row: 3, id: price.id, usd: '120', tmt: '' }];
    const preview = await post(adminToken, { dryRun: true, rows });
    const expected = preview.body.data.changes.map(
      (change: { id: string; from: { usd: string; tmt: string } }) => ({
        id: change.id,
        ...change.from,
      }),
    );

    const { status, body } = await post(adminToken, {
      dryRun: false,
      rows,
      expected,
    });

    expect(status).toBe(200);
    expect(body.data).toEqual({ updatedCount: 1, errors: [] });
    const stored = await prisma.prices.findUniqueOrThrow({
      where: { id: price.id },
    });
    expect(stored.price).toBe('120');
    expect(stored.priceInTmt).toBe(String(Math.ceil(120 * rate.rate)));
    expect(stored.priceCheckedAt.getTime()).toBeGreaterThan(
      LAST_CHECKED.getTime(),
    );
  });

  it('writes nothing when a price changed after the preview', async () => {
    const edited = await seedPrice('stale');
    const untouched = await seedPrice('stale-neighbour');
    const rows = [
      { row: 3, id: edited.id, usd: '130', tmt: '' },
      { row: 4, id: untouched.id, usd: '140', tmt: '' },
    ];
    const preview = await post(adminToken, { dryRun: true, rows });
    const expected = preview.body.data.changes.map(
      (change: { id: string; from: { usd: string; tmt: string } }) => ({
        id: change.id,
        ...change.from,
      }),
    );
    // Someone else saves the first price before this upload is approved.
    await prisma.prices.update({
      where: { id: edited.id },
      data: { price: '105' },
    });

    const { body } = await post(adminToken, {
      dryRun: false,
      rows,
      expected,
    });

    expect(body.data.updatedCount).toBe(0);
    expect(body.data.errors).toEqual([
      { row: 3, code: 'stale', name: `${PREFIX}stale` },
    ]);
    const neighbour = await prisma.prices.findUniqueOrThrow({
      where: { id: untouched.id },
    });
    expect(neighbour.price).toBe('100');
  });

  it('refuses to apply rows that were never previewed', async () => {
    const price = await seedPrice('unpreviewed');
    const { body } = await post(adminToken, {
      dryRun: false,
      rows: [{ row: 3, id: price.id, usd: '150', tmt: '' }],
    });

    expect(body.data.errors[0].code).toBe('stale');
    const stored = await prisma.prices.findUniqueOrThrow({
      where: { id: price.id },
    });
    expect(stored.price).toBe('100');
  });

  it('reports an unknown id and writes nothing', async () => {
    const { body } = await post(adminToken, {
      dryRun: false,
      rows: [{ row: 7, id: 'no-such-price', usd: '1', tmt: '' }],
      expected: [],
    });
    expect(body.data.errors).toEqual([{ row: 7, code: 'unknownPrice' }]);
  });
});
