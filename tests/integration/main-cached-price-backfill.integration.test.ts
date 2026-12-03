import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

// The harness migrates an empty database, so the migration is re-run here over
// real rows. It only fills empty values, so re-running it is safe.
const statements = readFileSync(
  'prisma/migrations/20261203110000_backfill_main_cached_price/migration.sql',
  'utf8',
)
  .replace(/^--.*$/gm, '')
  .split(';')
  .filter((statement) => statement.trim());

describe('main price cachedPrice backfill (integration)', () => {
  let prisma: PrismaClient;
  let categoryId: string;
  const prefix = `main-backfill-${Date.now()}`;

  const seed = (slug: string, price: string, cachedPrice: number | null) =>
    prisma.product.create({
      data: {
        slug: `${prefix}-${slug}`,
        name: `{"en":"${slug}"}`,
        categoryId,
        imgUrls: [],
        tags: [],
        videoUrls: [],
        price,
        cachedPrice,
      },
    });

  const cached = async (slug: string) =>
    (
      await prisma.product.findUniqueOrThrow({
        where: { slug: `${prefix}-${slug}` },
      })
    ).cachedPrice;

  beforeAll(async () => {
    const { databaseUrl, catalog } = await prepareIntegrationWorker();
    categoryId = catalog.categoryId;
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();

    const row = await prisma.prices.create({
      data: {
        name: prefix,
        price: '1',
        priceInTmt: '1283',
        displayPriceTmt: '1290',
        salePriceTmt: '1000',
      },
    });
    await seed('typed', '1500', null);
    await seed('typed-zero-cache', '1500', 0);
    await seed('row', `[${row.id}]`, null);
    await seed('kept', '1500', 900);
    await seed('junk', 'call us', null);

    for (const statement of statements) {
      // eslint-disable-next-line no-await-in-loop
      await prisma.$executeRawUnsafe(statement);
    }
  }, 180_000);

  afterAll(async () => {
    if (prisma != null) {
      await prisma.product.deleteMany({
        where: { slug: { startsWith: prefix } },
      });
      await prisma.prices.deleteMany({ where: { name: prefix } });
      await prisma.$disconnect();
    }
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  it('fills hand-typed and price-row main prices', async () => {
    expect(await cached('typed')).toBe(1500);
    expect(await cached('typed-zero-cache')).toBe(1500);
    expect(await cached('row')).toBe(1000);
  });

  it('leaves saved and unusable prices alone', async () => {
    expect(await cached('kept')).toBe(900);
    expect(await cached('junk')).toBeNull();
  });
});
