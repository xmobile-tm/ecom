import { execSync } from 'node:child_process';

import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { trimLocaleName, trimName } from '@/lib/trimName';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

/**
 * Runs prisma/migrations/20261224010000_trim_names over dirty rows. The harness
 * applies it to an empty database first; the file is safe to run again.
 */
const MIGRATION = 'prisma/migrations/20261224010000_trim_names/migration.sql';

const PREFIX = 'trimmig';

// Every character JavaScript's trim() removes.
const JS_SPACES = Array.from({ length: 0x10000 }, (_, code) =>
  String.fromCharCode(code),
)
  .filter((char) => char.trim() === '')
  .join('');

/** Stored names the migration has to treat like the runtime helper does. */
const LIKE_RUNTIME = [
  '  plain legacy text ',
  `${JS_SPACES}every kind of space${JS_SPACES}`,
  '\u200Bzero width space stays\u200B',
  JSON.stringify({
    ru: ' Телефон\u00A0',
    en: '\tPhone "X" \\ \n',
    tk: 'clean',
    tr: '   ',
    ch: ' 📱 \u0001 ',
  }),
  '{"en":"already clean","ru":"чисто"}',
  '{ "en": "clean but spaced out" }',
  '{"en":" nested ","extra":{"a":" kept "},"count":1,"none":null}',
  '{"en":" truncated json ',
  ' ["not", "an object"] ',
  ' "a json string" ',
  ' 123 ',
  '{}',
];

/** Stored names that must come out exactly as they went in. */
const LEFT_ALONE = [
  '',
  '   ',
  '{"en":"   ","ru":" name "}',
  '{"en":"","ru":"  "}',
  // Valid to JavaScript, but Postgres cannot turn these into text.
  '{"en":" nul \\u0000 "}',
  '{"en":" lone surrogate \\ud800 "}',
];

describe('trim_names migration (integration)', () => {
  let prisma: PrismaClient;
  let databaseUrl: string;
  let categoryId: string;

  const runMigration = () =>
    execSync(
      `yarn prisma db execute --file ${MIGRATION} --url "${databaseUrl}"`,
      {
        cwd: process.cwd(),
        stdio: 'pipe',
      },
    );

  beforeAll(async () => {
    const worker = await prepareIntegrationWorker();
    databaseUrl = worker.databaseUrl;
    categoryId = worker.catalog.categoryId;
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
  }, 180_000);

  afterAll(async () => {
    if (prisma != null) {
      await prisma.product.deleteMany({
        where: { slug: { startsWith: PREFIX } },
      });
      await prisma.category.deleteMany({
        where: { slug: { startsWith: PREFIX } },
      });
      await prisma.color.deleteMany({ where: { name: { contains: PREFIX } } });
      await prisma.brand.deleteMany({ where: { name: { contains: PREFIX } } });
      await prisma.prices.deleteMany({ where: { name: { contains: PREFIX } } });
      await prisma.dollarRate.deleteMany({
        where: { name: { contains: PREFIX } },
      });
      await prisma.$disconnect();
    }
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  it('cleans product and category names like the runtime helper', async () => {
    const names = [...LIKE_RUNTIME, ...LEFT_ALONE];
    await Promise.all(
      names.flatMap((name, i) => [
        prisma.product.create({
          data: { slug: `${PREFIX}-p${i}`, name, categoryId },
        }),
        prisma.category.create({ data: { slug: `${PREFIX}-c${i}`, name } }),
      ]),
    );

    runMigration();

    const expected = [...LIKE_RUNTIME.map(trimLocaleName), ...LEFT_ALONE];
    const stored = await Promise.all(
      names.map(async (_, i) => ({
        product: await prisma.product.findUniqueOrThrow({
          where: { slug: `${PREFIX}-p${i}` },
        }),
        category: await prisma.category.findUniqueOrThrow({
          where: { slug: `${PREFIX}-c${i}` },
        }),
      })),
    );
    expect(stored.map((row) => row.product.name)).toEqual(expected);
    expect(stored.map((row) => row.category.name)).toEqual(expected);
  });

  it('cleans brand, colour, price and rate names, skipping clashes', async () => {
    const brandNames = [
      `\u00A0${PREFIX} lone `,
      `${PREFIX} taken`,
      ` ${PREFIX} taken `,
      ` ${PREFIX} twins`,
      `${PREFIX} twins `,
    ];
    const brands = await Promise.all(
      brandNames.map((name) => prisma.brand.create({ data: { name } })),
    );

    const [first, second] = brands;
    const colorRows = [
      { name: ` ${PREFIX} red `, brandId: first.id },
      // The same name under another brand is no clash.
      { name: `${PREFIX} red`, brandId: second.id },
      { name: ` ${PREFIX} blue`, brandId: second.id },
      { name: `${PREFIX} blue `, brandId: second.id },
      { name: ` ${PREFIX} grey`, brandId: null },
      { name: `${PREFIX} grey`, brandId: null },
      { name: `${PREFIX} pink\n`, brandId: null },
    ];
    const colors = await Promise.all(
      colorRows.map((data, i) =>
        prisma.color.create({ data: { ...data, hex: `#00000${i}` } }),
      ),
    );

    const rateRows = [
      { name: ` ${PREFIX} cash `, currency: 'TMT' as const },
      { name: `${PREFIX} cash`, currency: 'USD' as const },
      { name: ` ${PREFIX} bank`, currency: 'TMT' as const },
      { name: `${PREFIX} bank `, currency: 'TMT' as const },
    ];
    const rates = await Promise.all(
      rateRows.map((data) =>
        prisma.dollarRate.create({ data: { ...data, rate: 1 } }),
      ),
    );

    // Price names are not unique, so twins are both cleaned.
    const priceNames = [` ${PREFIX} price`, `${PREFIX} price\t`, '  '];
    const prices = await Promise.all(
      priceNames.map((name) =>
        prisma.prices.create({ data: { name, price: '1' } }),
      ),
    );

    runMigration();

    const namesOf = (
      created: { id: string | number }[],
      rows: { id: string | number; name: string }[],
    ) => created.map(({ id }) => rows.find((row) => row.id === id)?.name);

    expect(namesOf(brands, await prisma.brand.findMany())).toEqual([
      `${PREFIX} lone`,
      ...brandNames.slice(1),
    ]);
    expect(namesOf(colors, await prisma.color.findMany())).toEqual([
      `${PREFIX} red`,
      `${PREFIX} red`,
      ` ${PREFIX} blue`,
      `${PREFIX} blue `,
      ` ${PREFIX} grey`,
      `${PREFIX} grey`,
      `${PREFIX} pink`,
    ]);
    expect(namesOf(rates, await prisma.dollarRate.findMany())).toEqual([
      `${PREFIX} cash`,
      `${PREFIX} cash`,
      ` ${PREFIX} bank`,
      `${PREFIX} bank `,
    ]);
    expect(namesOf(prices, await prisma.prices.findMany())).toEqual([
      trimName(priceNames[0]),
      trimName(priceNames[1]),
      '  ',
    ]);

    await prisma.prices.delete({ where: { id: prices[2].id } });
  });
});
