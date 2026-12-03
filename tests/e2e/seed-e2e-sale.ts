import { PrismaClient } from '@prisma/client';

import { E2E_SALE } from './fixtures/sale';

const name = (label: string) =>
  JSON.stringify({
    tk: label,
    en: label,
    ru: label,
    ch: label,
    tr: label,
  });

// DATABASE_URL is the e2e container's: global setup exports it to workers.
async function withPrisma(run: (prisma: PrismaClient) => Promise<void>) {
  const prisma = new PrismaClient();
  try {
    await run(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

const remove = async (prisma: PrismaClient) => {
  await prisma.product.deleteMany({ where: { id: E2E_SALE.productId } });
  await prisma.prices.deleteMany({ where: { id: E2E_SALE.priceId } });
  await prisma.category.deleteMany({ where: { id: E2E_SALE.categoryId } });
};

export const removeE2eSale = () => withPrisma(remove);

/**
 * One product at its normal price, in a category of its own. Created by the
 * spec rather than global setup, and removed afterwards, so other specs don't
 * see a sale.
 */
export const seedE2eSale = () =>
  withPrisma(async (prisma) => {
    await remove(prisma); // a retry starts without the sale again
    await prisma.category.create({
      data: {
        id: E2E_SALE.categoryId,
        name: name('E2E Sale Category'),
        slug: E2E_SALE.categorySlug,
        sortOrder: 98,
      },
    });
    await prisma.prices.create({
      data: {
        id: E2E_SALE.priceId,
        name: E2E_SALE.priceName,
        price: '100',
        priceInTmt: E2E_SALE.regularPrice,
        displayPriceTmt: E2E_SALE.regularPrice,
      },
    });
    await prisma.product.create({
      data: {
        id: E2E_SALE.productId,
        slug: E2E_SALE.productSlug,
        name: name(E2E_SALE.productName),
        categoryId: E2E_SALE.categoryId,
        price: `[${E2E_SALE.priceId}]`,
        imgUrls: ['e2e-sale-product.webp'],
        cachedPrice: 1000,
        tags: [],
        videoUrls: [],
        // Old, so it never counts as one of the newest products.
        createdAt: new Date('2020-01-01T00:00:00Z'),
      },
    });
  });
