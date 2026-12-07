import { PrismaClient } from '@prisma/client';

import { E2E_FEED } from './fixtures/feed';

const name = (label: string) =>
  JSON.stringify({ tk: label, en: label, ru: label, ch: label, tr: label });

async function withPrisma(run: (prisma: PrismaClient) => Promise<void>) {
  // DATABASE_URL is the e2e container's: global setup exports it to workers.
  const prisma = new PrismaClient();
  try {
    await run(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

const remove = async (prisma: PrismaClient) => {
  const categoryIds = [
    E2E_FEED.alphaUuid,
    E2E_FEED.betaUuid,
    E2E_FEED.rootUuid,
  ];
  await prisma.product.deleteMany({
    where: { categoryId: { in: categoryIds } },
  });
  await prisma.prices.deleteMany({ where: { id: E2E_FEED.priceUuid } });
  await prisma.category.deleteMany({
    where: { id: { in: [E2E_FEED.alphaUuid, E2E_FEED.betaUuid] } },
  });
  await prisma.category.deleteMany({ where: { id: E2E_FEED.rootUuid } });
  await prisma.brand.deleteMany({
    where: { id: { in: [E2E_FEED.brandOneUuid, E2E_FEED.brandTwoUuid] } },
  });
};

export const removeE2eFeed = () => withPrisma(remove);

/**
 * Created by the spec rather than global setup, and removed afterwards. The
 * products are dated years back so home's newest rows (and other specs that
 * read them) keep showing the main e2e catalog.
 */
export const seedE2eFeed = () =>
  withPrisma(async (prisma) => {
    await remove(prisma);
    await prisma.category.create({
      data: {
        id: E2E_FEED.rootUuid,
        name: name('E2E Feed Root'),
        slug: E2E_FEED.rootSlug,
        sortOrder: 97,
      },
    });
    await prisma.category.create({
      data: {
        id: E2E_FEED.alphaUuid,
        name: name('E2E Feed Alpha'),
        slug: E2E_FEED.alphaSlug,
        predecessorId: E2E_FEED.rootUuid,
        sortOrder: 0,
      },
    });
    await prisma.category.create({
      data: {
        id: E2E_FEED.betaUuid,
        name: name('E2E Feed Beta'),
        slug: E2E_FEED.betaSlug,
        predecessorId: E2E_FEED.rootUuid,
        sortOrder: 1,
      },
    });
    await prisma.brand.createMany({
      data: [
        { id: E2E_FEED.brandOneUuid, name: E2E_FEED.brandOneName },
        { id: E2E_FEED.brandTwoUuid, name: E2E_FEED.brandTwoName },
      ],
    });
    await prisma.prices.create({
      data: {
        id: E2E_FEED.priceUuid,
        name: 'e2e-feed-price',
        price: '1',
        priceInTmt: '55.55',
      },
    });
    const product = (
      slug: string,
      label: string,
      categoryId: string,
      i: number,
      outOfStock = false,
      brandId: string = E2E_FEED.brandOneUuid,
    ) =>
      prisma.product.create({
        data: {
          slug,
          name: name(label),
          categoryId,
          brandId,
          imgUrls: ['e2e-feed-product.webp'],
          cachedPrice: 555,
          tags: [],
          videoUrls: [],
          price: `[${E2E_FEED.priceUuid}]`,
          outOfStockAt: outOfStock ? new Date('2020-01-01') : null,
          createdAt: new Date(Date.UTC(2020, 0, 1, 0, i)),
        },
      });
    for (let i = 1; i <= E2E_FEED.alphaCount; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await product(
        E2E_FEED.alphaProductSlug(i),
        `E2E Feed Alpha ${i}`,
        E2E_FEED.alphaUuid,
        i,
      );
    }
    for (let i = 1; i <= E2E_FEED.betaCount; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await product(
        E2E_FEED.betaProductSlug(i),
        `E2E Feed Beta ${i}`,
        E2E_FEED.betaUuid,
        100 + i,
        false,
        // Beta 1 and 2 are brand Two; Beta 3 is brand One like Alpha.
        i <= 2 ? E2E_FEED.brandTwoUuid : E2E_FEED.brandOneUuid,
      );
    }
    await product(
      E2E_FEED.soldOutSlug,
      'E2E Feed Beta Sold Out',
      E2E_FEED.betaUuid,
      200,
      true,
      E2E_FEED.brandTwoUuid,
    );
  });
