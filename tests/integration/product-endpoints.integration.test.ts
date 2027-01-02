import type { NextApiRequest, NextApiResponse } from 'next';
import { createMocks } from 'node-mocks-http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

describe('Product utility endpoints (integration)', () => {
  let categoryId: string;
  let brandId: string;
  let productSlug: string;
  let productId: string;

  beforeAll(async () => {
    const { catalog } = await prepareIntegrationWorker();
    categoryId = catalog.categoryId;
    brandId = catalog.brandId;
    productSlug = catalog.productSlug;
    productId = catalog.productId;
  }, 180_000);

  afterAll(async () => {
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  it('GET /api/product/slugs returns all active product slugs including seed', async () => {
    const handler = (await import('@/pages/api/product/slugs.page')).default;
    const { req, res } = createMocks({
      method: 'GET',
      url: '/api/product/slugs',
    });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    expect(res._getStatusCode()).toBe(200);
    const slugs = JSON.parse(res._getData() as string).data as string[];
    expect(slugs).toContain(productSlug);
  });

  it('GET /api/product/slugs orders by 30-day views, ignores old views, breaks ties by id, and omits deleted products', async () => {
    const dbClient = (await import('@/lib/dbClient')).default;
    const { DIM, STORED } = await import('@/lib/analytics/metrics/stored');
    const { localDay, shiftDay } = await import('@/lib/analytics/time');
    const handler = (await import('@/pages/api/product/slugs.page')).default;

    const today = localDay(new Date());
    const dayInsideBoundary = shiftDay(today, -29);
    const dayMidWindow = shiftDay(today, -10);
    const dayOutsideBoundary = shiftDay(today, -30);
    const toDate = (day: string) => new Date(`${day}T00:00:00Z`);

    const makeProduct = (slug: string, deletedAt: Date | null = null) =>
      dbClient.product.create({
        data: {
          slug,
          name: JSON.stringify({ en: slug }),
          categoryId,
          brandId,
          imgUrls: [],
          tags: [],
          videoUrls: [],
          deletedAt,
        },
        select: { id: true, slug: true },
      });

    const createdIds: string[] = [];
    const unknownProductId = '00000000-0000-0000-0000-000000000000';

    try {
      const mostViewed = await makeProduct('slugs-test-most-viewed');
      const secondViewed = await makeProduct('slugs-test-second-viewed');
      const onlyOldViews = await makeProduct('slugs-test-only-old-views');
      const neverViewed = await makeProduct('slugs-test-never-viewed');
      const deletedWithViews = await makeProduct(
        'slugs-test-deleted-with-views',
        new Date(),
      );
      createdIds.push(
        mostViewed.id,
        secondViewed.id,
        onlyOldViews.id,
        neverViewed.id,
        deletedWithViews.id,
      );

      await dbClient.analyticsDaily.createMany({
        data: [
          // 5 + 7 = 12 inside the 30-day window (including the -29 boundary).
          {
            day: toDate(today),
            metric: STORED.productViews,
            dimension: DIM.product,
            dimensionValue: mostViewed.id,
            value: BigInt(5),
          },
          {
            day: toDate(dayInsideBoundary),
            metric: STORED.productViews,
            dimension: DIM.product,
            dimensionValue: mostViewed.id,
            value: BigInt(7),
          },
          // 10 inside window; 100 at -30 must not count.
          {
            day: toDate(dayMidWindow),
            metric: STORED.productViews,
            dimension: DIM.product,
            dimensionValue: secondViewed.id,
            value: BigInt(10),
          },
          {
            day: toDate(dayOutsideBoundary),
            metric: STORED.productViews,
            dimension: DIM.product,
            dimensionValue: secondViewed.id,
            value: BigInt(100),
          },
          // Only old views: behaves as never viewed.
          {
            day: toDate(dayOutsideBoundary),
            metric: STORED.productViews,
            dimension: DIM.product,
            dimensionValue: onlyOldViews.id,
            value: BigInt(50),
          },
          // Soft-deleted and unknown products with high views must be ignored.
          {
            day: toDate(today),
            metric: STORED.productViews,
            dimension: DIM.product,
            dimensionValue: deletedWithViews.id,
            value: BigInt(999),
          },
          {
            day: toDate(today),
            metric: STORED.productViews,
            dimension: DIM.product,
            dimensionValue: unknownProductId,
            value: BigInt(500),
          },
        ],
      });

      const { req, res } = createMocks({
        method: 'GET',
        url: '/api/product/slugs',
      });
      await handler(
        req as unknown as NextApiRequest,
        res as unknown as NextApiResponse,
      );

      expect(res._getStatusCode()).toBe(200);
      const slugs = JSON.parse(res._getData() as string).data as string[];

      expect(slugs).not.toContain(deletedWithViews.slug);
      expect(slugs.indexOf(mostViewed.slug)).toBe(0);
      expect(slugs.indexOf(secondViewed.slug)).toBe(1);

      const zeroViewInIdOrder = [onlyOldViews, neverViewed].sort((a, b) =>
        a.id < b.id ? -1 : 1,
      );
      expect(slugs.indexOf(zeroViewInIdOrder[0].slug)).toBeGreaterThan(
        slugs.indexOf(secondViewed.slug),
      );
      expect(slugs.indexOf(zeroViewInIdOrder[1].slug)).toBeGreaterThan(
        slugs.indexOf(zeroViewInIdOrder[0].slug),
      );
    } finally {
      await dbClient.analyticsDaily.deleteMany({
        where: {
          metric: STORED.productViews,
          dimension: DIM.product,
          dimensionValue: { in: [...createdIds, unknownProductId] },
        },
      });
      if (createdIds.length > 0) {
        await dbClient.product.deleteMany({
          where: { id: { in: createdIds } },
        });
      }
    }
  });

  it('GET /api/product/slugs returns 405 for POST', async () => {
    const handler = (await import('@/pages/api/product/slugs.page')).default;
    const { req, res } = createMocks({
      method: 'POST',
      url: '/api/product/slugs',
    });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    expect(res._getStatusCode()).toBe(405);
  });

  it('GET /api/product/new returns seeded product on page 1', async () => {
    const handler = (await import('@/pages/api/product/new.page')).default;
    const { req, res } = createMocks({
      method: 'GET',
      url: '/api/product/new',
      query: { page: '1' },
    });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    expect(res._getStatusCode()).toBe(200);
    const rows = JSON.parse(res._getData() as string).data as { id: string }[];
    expect(rows.some((p) => p.id === productId)).toBe(true);
  });

  it('GET /api/product/new returns 405 for POST', async () => {
    const handler = (await import('@/pages/api/product/new.page')).default;
    const { req, res } = createMocks({
      method: 'POST',
      url: '/api/product/new',
    });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    expect(res._getStatusCode()).toBe(405);
  });
});
