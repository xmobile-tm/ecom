import { STARTING_SETTINGS } from '@/pages/lib/mascot/settings';
import { PrismaClient } from '@prisma/client';

import { E2E_MASCOT } from './fixtures/mascot';
import { E2E_USERS } from './fixtures/procurement';

const name = (label: string) =>
  JSON.stringify({ tk: label, en: label, ru: label, ch: label, tr: label });

// DATABASE_URL is the e2e container's: global setup exports it to workers.
async function withPrisma(run: (prisma: PrismaClient) => Promise<void>) {
  const prisma = new PrismaClient();
  try {
    await run(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

/** By himself he hardly ever stands still, and a finger has to find him. */
const CALM = { ...STARTING_SETTINGS, restMin: 10, restMax: 20 };

const inCategory = { categoryId: E2E_MASCOT.categoryId };

const remove = async (prisma: PrismaClient) => {
  await prisma.cartItem.deleteMany({ where: { product: inCategory } });
  await prisma.product.deleteMany({ where: inCategory });
  await prisma.prices.deleteMany({ where: { id: E2E_MASCOT.priceId } });
  await prisma.category.deleteMany({ where: { id: E2E_MASCOT.categoryId } });
  await prisma.mascotConfig.deleteMany();
};

export const removeE2eMascot = () => withPrisma(remove);

/** Created by the spec rather than global setup, and removed afterwards. */
export const seedE2eMascot = () =>
  withPrisma(async (prisma) => {
    await remove(prisma);
    await prisma.mascotConfig.create({ data: { settings: CALM } });
    await prisma.category.create({
      data: {
        id: E2E_MASCOT.categoryId,
        name: name('E2E Mascot Category'),
        slug: E2E_MASCOT.categorySlug,
        sortOrder: 96,
      },
    });
    await prisma.prices.create({
      data: {
        id: E2E_MASCOT.priceId,
        name: 'e2e-mascot-price',
        price: '1',
        priceInTmt: '77.77',
      },
    });
    await prisma.product.createMany({
      data: Array.from({ length: E2E_MASCOT.productCount }, (_, i) => ({
        slug: E2E_MASCOT.productSlug(i + 1),
        name: name(E2E_MASCOT.productName(i + 1)),
        categoryId: E2E_MASCOT.categoryId,
        imgUrls: ['e2e-mascot-product.webp'],
        cachedPrice: 777,
        tags: [],
        videoUrls: [],
        price: `[${E2E_MASCOT.priceId}]`,
        // Old, so they never count as the newest products on the home page.
        createdAt: new Date(Date.UTC(2020, 0, 1, 0, -i)),
      })),
    });
  });

/** Puts exactly these products (by number) in the admin's cart, one of each. */
export const fillAdminCart = (products: number[]) =>
  withPrisma(async (prisma) => {
    const userId = E2E_USERS.admin.id;
    await prisma.cartItem.deleteMany({ where: { userId } });
    const found = await prisma.product.findMany({
      where: { slug: { in: products.map(E2E_MASCOT.productSlug) } },
    });
    await prisma.cartItem.createMany({
      data: found.map(({ id }) => ({ userId, productId: id, quantity: 1 })),
    });
  });
