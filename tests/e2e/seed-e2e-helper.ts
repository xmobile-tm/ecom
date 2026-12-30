import { PrismaClient } from '@prisma/client';

import { E2E_USERS } from './fixtures/procurement';

export const E2E_HELPER = {
  categoryId: '44444444-e2e0-4444-b444-444444444401',
  categorySlug: 'e2e-helper-category',
  product: {
    id: '44444444-e2e0-4444-b444-444444444402',
    slug: 'e2e-helper-phone',
    // Sorts before other specs' products (the endless feed adds 27), which would
    // otherwise push it to the second page of the admin list.
    name: 'A E2E Helper Phone',
  },
  /** Soft-deleted, so it is listed on the Deleted products page. */
  deletedProduct: {
    id: '44444444-e2e0-4444-b444-444444444403',
    slug: 'e2e-helper-gone',
    name: 'E2E Helper Deleted Phone With A Fairly Long Name 512GB',
  },
  /** The server wants a brand to restore a product. */
  brandId: '44444444-e2e0-4444-b444-444444444405',
  /** Long on purpose: it must wrap instead of widening a card. */
  price: {
    id: '44444444-e2e0-4444-b444-444444444404',
    name: 'e2e-helper-price-with-a-rather-long-name',
  },
} as const;

const name = (label: string) =>
  JSON.stringify({
    tk: label,
    en: label,
    ru: label,
    ch: label,
    tr: label,
  });

// DATABASE_URL is the e2e container's: global setup exports it to workers.
export async function withPrisma<T>(
  run: (prisma: PrismaClient) => Promise<T>,
): Promise<T> {
  const prisma = new PrismaClient();
  try {
    return await run(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

const remove = async (prisma: PrismaClient) => {
  await prisma.suggestion.deleteMany({
    where: { authorId: E2E_USERS.helper.id },
  });
  await prisma.product.deleteMany({
    where: { categoryId: E2E_HELPER.categoryId },
  });
  await prisma.prices.deleteMany({ where: { id: E2E_HELPER.price.id } });
  await prisma.brand.deleteMany({ where: { id: E2E_HELPER.brandId } });
  await prisma.category.deleteMany({ where: { id: E2E_HELPER.categoryId } });
};

export const removeE2eHelper = () => withPrisma(remove);

/**
 * A price, the product that shows it and a deleted product. Created by the
 * spec rather than global setup, so other specs don't see them.
 */
export const seedE2eHelper = () =>
  withPrisma(async (prisma) => {
    await remove(prisma); // a retry starts clean
    await prisma.category.create({
      data: {
        id: E2E_HELPER.categoryId,
        name: name('E2E Helper Category'),
        slug: E2E_HELPER.categorySlug,
        sortOrder: 98,
      },
    });
    await prisma.brand.create({
      data: { id: E2E_HELPER.brandId, name: 'E2E Helper Brand' },
    });
    await prisma.prices.create({
      data: {
        id: E2E_HELPER.price.id,
        name: E2E_HELPER.price.name,
        price: '100',
        priceInTmt: '1950',
        displayPriceTmt: '1950',
      },
    });
    const product = (
      {
        id,
        slug,
        name: label,
      }: (typeof E2E_HELPER)['product' | 'deletedProduct'],
      deletedAt: Date | null,
    ) => ({
      id,
      slug,
      name: name(label),
      categoryId: E2E_HELPER.categoryId,
      brandId: E2E_HELPER.brandId,
      price: `[${E2E_HELPER.price.id}]`,
      imgUrls: ['e2e-helper-product.webp'],
      cachedPrice: 1000,
      tags: [] as string[],
      videoUrls: [] as string[],
      deletedAt,
      // Old, so it never counts as one of the newest products.
      createdAt: new Date('2020-01-01T00:00:00Z'),
    });
    await prisma.product.create({ data: product(E2E_HELPER.product, null) });
    await prisma.product.create({
      data: product(E2E_HELPER.deletedProduct, new Date()),
    });
  });
