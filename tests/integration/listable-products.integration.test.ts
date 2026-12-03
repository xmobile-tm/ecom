import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks, RequestMethod } from 'node-mocks-http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { signupTestUser } from './shared/signup-test-user';
import { createStaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;

async function call(
  load: () => Promise<{ default: Handler }>,
  url: string,
  options: {
    method?: RequestMethod;
    query?: Record<string, string>;
    body?: object;
    token?: string;
  } = {},
) {
  const handler = (await load()).default;
  const { req, res } = createMocks({
    method: options.method ?? 'GET',
    url,
    query: options.query ?? {},
    body: options.body,
    headers: options.token ? { authorization: `Bearer ${options.token}` } : {},
  });
  await handler(
    req as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return { status: res._getStatusCode(), json: res._getJSONData() };
}

const productApi = () => import('@/pages/api/product/index.page');

describe('Products without images (integration)', () => {
  let prisma: PrismaClient;
  let categoryId: string;
  let brandId: string;
  let withImageId: string;
  let noImageId: string;
  let noImageSlug: string;

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();

    const stamp = Date.now();
    const category = await prisma.category.create({
      data: { name: '{"en":"Listable"}', slug: `listable-${stamp}` },
    });
    categoryId = category.id;
    brandId = (
      await prisma.brand.create({ data: { name: `Listable brand ${stamp}` } })
    ).id;

    const product = (slug: string, imgUrls: string[]) =>
      prisma.product.create({
        data: {
          slug: `${slug}-${stamp}`,
          name: `{"en":"${slug}"}`,
          categoryId,
          brandId,
          imgUrls,
          tags: [],
          videoUrls: [],
          price: '10',
          cachedPrice: 10,
        },
      });
    withImageId = (await product('listable-photo', ['/media/listable.webp']))
      .id;
    const noImage = await product('listable-no-photo', []);
    noImageId = noImage.id;
    noImageSlug = noImage.slug!;
  }, 180_000);

  afterAll(async () => {
    // Shared database: newer products would push the seeded one off the
    // first page that later files read.
    await prisma?.product.deleteMany({ where: { categoryId } });
    await prisma?.category.deleteMany({ where: { id: categoryId } });
    await prisma?.brand.deleteMany({ where: { id: brandId } });
    await prisma?.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  it('leaves them out of the catalog, its count and its category facets', async () => {
    const list = await call(productApi, '/api/product', {
      query: { categoryId },
    });
    expect(list.json.data.map(({ id }: { id: string }) => id)).toEqual([
      withImageId,
    ]);

    const count = await call(productApi, '/api/product', {
      query: { categoryId, count: 'true' },
    });
    expect(count.json.data).toBe(1);

    const facets = await call(productApi, '/api/product', {
      query: { categoryId, facets: 'categories' },
    });
    expect(facets.json.data).toEqual([{ categoryId, count: 1 }]);
  });

  it('lists them, and counts them, for a staff token only', async () => {
    const listIds = async (token?: string) =>
      (
        await call(productApi, '/api/product', {
          query: { categoryId },
          token,
        })
      ).json.data.map(({ id }: { id: string }) => id);

    const staff = await createStaffPrincipal(prisma, UserRole.ADMIN);
    const shopper = await signupTestUser('listable-shopper');
    try {
      expect([...(await listIds(staff.accessToken))].sort()).toEqual(
        [withImageId, noImageId].sort(),
      );
      const count = await call(productApi, '/api/product', {
        query: { categoryId, count: 'true' },
        token: staff.accessToken,
      });
      expect(count.json.data).toBe(2);

      expect(await listIds(shopper.accessToken)).toEqual([withImageId]);
      expect(await listIds('not-a-jwt')).toEqual([withImageId]);
    } finally {
      await prisma.user.deleteMany({ where: { id: staff.userId } });
    }
  });

  it('lists only them with imageless=1, for staff only', async () => {
    const staff = await createStaffPrincipal(prisma, UserRole.ADMIN);
    const shopper = await signupTestUser('listable-imageless');
    const query = { categoryId, imageless: '1' };
    try {
      const list = await call(productApi, '/api/product', {
        query,
        token: staff.accessToken,
      });
      expect(list.json.data.map(({ id }: { id: string }) => id)).toEqual([
        noImageId,
      ]);
      const count = await call(productApi, '/api/product', {
        query: { ...query, count: 'true' },
        token: staff.accessToken,
      });
      expect(count.json.data).toBe(1);

      // Anyone else learns nothing, rather than getting the normal list.
      for (const token of [shopper.accessToken, undefined]) {
        // eslint-disable-next-line no-await-in-loop
        const denied = await call(productApi, '/api/product', {
          query,
          token,
        });
        expect(denied.json.data).toEqual([]);
      }
    } finally {
      await prisma.user.deleteMany({ where: { id: staff.userId } });
    }
  });

  it('leaves them out of the filter counts', async () => {
    const { json } = await call(
      () => import('@/pages/api/product/filters.page'),
      '/api/product/filters',
      { query: { categoryId } },
    );
    expect(json.data.total).toBe(1);
    expect(json.data.brandCounts).toEqual({ [brandId]: 1 });
  });

  it('counts them in the filters for staff, alone with imageless=1', async () => {
    const filters = () => import('@/pages/api/product/filters.page');
    const total = async (query: Record<string, string>, token?: string) =>
      (await call(filters, '/api/product/filters', { query, token })).json.data
        .total;
    const staff = await createStaffPrincipal(prisma, UserRole.ADMIN);
    const shopper = await signupTestUser('listable-filters');
    try {
      expect(await total({ categoryId }, staff.accessToken)).toBe(2);
      expect(
        await total({ categoryId, imageless: '1' }, staff.accessToken),
      ).toBe(1);
      expect(await total({ categoryId }, shopper.accessToken)).toBe(1);
      expect(
        await total({ categoryId, imageless: '1' }, shopper.accessToken),
      ).toBe(0);
    } finally {
      await prisma.user.deleteMany({ where: { id: staff.userId } });
    }
  });

  it('leaves them out of new products', async () => {
    const { json } = await call(
      () => import('@/pages/api/product/new.page'),
      '/api/product/new',
    );
    const ids = json.data.map(({ id }: { id: string }) => id);
    expect(ids).toContain(withImageId);
    expect(ids).not.toContain(noImageId);
  });

  it('leaves unpriced products out, even under a max price', async () => {
    const unpriced = await Promise.all(
      [null, 0].map((cachedPrice, index) =>
        prisma.product.create({
          data: {
            slug: `listable-unpriced-${index}-${Date.now()}`,
            name: '{"en":"unpriced"}',
            categoryId,
            brandId,
            imgUrls: ['/media/listable.webp'],
            cachedPrice,
          },
        }),
      ),
    );
    try {
      for (const query of [{ categoryId }, { categoryId, maxPrice: '100' }]) {
        // eslint-disable-next-line no-await-in-loop
        const list = await call(productApi, '/api/product', { query });
        expect(list.json.data.map(({ id }: { id: string }) => id)).toEqual([
          withImageId,
        ]);
      }
    } finally {
      await prisma.product.deleteMany({
        where: { id: { in: unpriced.map(({ id }) => id) } },
      });
    }
  });

  it('lists only unpriced ones with priceless=1, for staff only', async () => {
    const unpriced = await prisma.product.create({
      data: {
        slug: `listable-priceless-${Date.now()}`,
        name: '{"en":"priceless"}',
        categoryId,
        brandId,
        imgUrls: ['/media/listable.webp'],
      },
    });
    const staff = await createStaffPrincipal(prisma, UserRole.ADMIN);
    const query = { categoryId, priceless: '1' };
    try {
      const list = await call(productApi, '/api/product', {
        query,
        token: staff.accessToken,
      });
      expect(list.json.data.map(({ id }: { id: string }) => id)).toEqual([
        unpriced.id,
      ]);

      const denied = await call(productApi, '/api/product', { query });
      expect(denied.json.data).toEqual([]);
    } finally {
      await prisma.product.delete({ where: { id: unpriced.id } });
      await prisma.user.deleteMany({ where: { id: staff.userId } });
    }
  });

  it('empties the saved price when the base price is deleted', async () => {
    const price = await prisma.prices.create({
      data: { name: `listable ${Date.now()}`, price: '1', priceInTmt: '20' },
    });
    const product = await prisma.product.create({
      data: {
        slug: `listable-deleted-price-${Date.now()}`,
        name: '{"en":"deleted price"}',
        categoryId,
        brandId,
        price: `[${price.id}]`,
        cachedPrice: 20,
      },
    });
    const staff = await createStaffPrincipal(prisma, UserRole.ADMIN);
    try {
      await call(() => import('@/pages/api/prices/index.page'), '/api/prices', {
        method: 'DELETE',
        query: { id: price.id },
        token: staff.accessToken,
      });
      const after = await prisma.product.findUniqueOrThrow({
        where: { id: product.id },
      });
      expect(after.cachedPrice).toBeNull();
    } finally {
      await prisma.product.delete({ where: { id: product.id } });
      await prisma.user.deleteMany({ where: { id: staff.userId } });
    }
  });

  it('still opens them at their own URL', async () => {
    const { status, json } = await call(productApi, '/api/product', {
      query: { productSlug: noImageSlug },
    });
    expect(status).toBe(200);
    expect(json.data.id).toBe(noImageId);
  });

  it('drops them from the favorites list but keeps the heart', async () => {
    const session = await signupTestUser('listable-fav');
    const favorites = () => import('@/pages/api/favorites.page');
    await Promise.all(
      [withImageId, noImageId].map((productId) =>
        call(favorites, '/api/favorites', {
          method: 'POST',
          body: { productId },
          token: session.accessToken,
        }),
      ),
    );

    const list = await call(favorites, '/api/favorites', {
      token: session.accessToken,
    });
    expect(list.json.data.map(({ id }: { id: string }) => id)).toEqual([
      withImageId,
    ]);

    const ids = await call(favorites, '/api/favorites', {
      query: { ids: '1' },
      token: session.accessToken,
    });
    expect([...ids.json.data].sort()).toEqual([withImageId, noImageId].sort());
  });
});
