import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient } from '@prisma/client';
import { createMocks, RequestMethod } from 'node-mocks-http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;

const ROUTES: Record<string, () => Promise<{ default: unknown }>> = {
  '/api/brand': () => import('@/pages/api/brand/index.page'),
  '/api/colors': () => import('@/pages/api/colors/index.page'),
  '/api/prices': () => import('@/pages/api/prices/index.page'),
  '/api/prices/rate': () => import('@/pages/api/prices/rate.page'),
  '/api/prices/assign-rate': () =>
    import('@/pages/api/prices/assign-rate.page'),
  '/api/prices/brands': () => import('@/pages/api/prices/brands.page'),
  '/api/prices/categories': () => import('@/pages/api/prices/categories.page'),
  '/api/prices/bulk': () => import('@/pages/api/prices/bulk.page'),
  '/api/prices/stale': () => import('@/pages/api/prices/stale.page'),
};

describe('Helper on the brand, color and price routes (integration)', () => {
  let prisma: PrismaClient;
  let helper: { userId: string; accessToken: string };
  let free: { userId: string; accessToken: string };
  let brandId: string;
  let colorId: string;
  let priceId: string;
  let rateId: number;

  const call = async (
    token: string,
    method: RequestMethod,
    url: string,
    {
      body,
      query,
    }: { body?: object; query?: Record<string, string | string[]> } = {},
  ) => {
    const handler = (await ROUTES[url]()).default as Handler;
    const { req, res } = createMocks({
      method,
      url,
      headers: { authorization: `Bearer ${token}` },
      body: body as Record<string, unknown>,
      query,
    });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    return {
      status: res._getStatusCode(),
      body: JSON.parse(res._getData() as string),
    };
  };

  const snapshot = async () => ({
    brands: await prisma.brand.findMany({ orderBy: { id: 'asc' } }),
    colors: await prisma.color.findMany({ orderBy: { id: 'asc' } }),
    prices: await prisma.prices.findMany({ orderBy: { id: 'asc' } }),
    rates: await prisma.dollarRate.findMany({ orderBy: { id: 'asc' } }),
  });

  // Each would succeed for an Admin, so an unchanged database means the gate
  // stopped it.
  const writes = (): [RequestMethod, string, Parameters<typeof call>[3]][] => [
    ['POST', '/api/brand', { body: { name: 'HelperTest New Brand' } }],
    ['PUT', '/api/brand', { body: { id: brandId, name: 'HelperTest Other' } }],
    ['PATCH', '/api/brand', { body: { order: [brandId] } }],
    ['DELETE', '/api/brand', { query: { id: brandId } }],
    ['POST', '/api/colors', { body: { name: 'HelperTest', hex: '#123456' } }],
    [
      'PUT',
      '/api/colors',
      { body: { colorPairs: [{ id: colorId, name: 'HelperTest Red' }] } },
    ],
    ['DELETE', '/api/colors', { query: { id: colorId } }],
    ['POST', '/api/prices', { body: { name: 'HelperTest New', price: '5' } }],
    [
      'PUT',
      '/api/prices',
      { body: { pricePairs: [{ id: priceId, price: '99' }] } },
    ],
    ['DELETE', '/api/prices', { query: { id: priceId } }],
    ['POST', '/api/prices/rate', { body: { name: 'HelperTest2', rate: 30 } }],
    ['PUT', '/api/prices/rate', { body: { id: rateId, rate: 40 } }],
    ['DELETE', '/api/prices/rate', { body: { id: rateId } }],
    [
      'PUT',
      '/api/prices/assign-rate',
      { body: { priceIds: [priceId], rateId } },
    ],
    [
      'POST',
      '/api/prices/bulk',
      {
        body: {
          dryRun: false,
          rows: [{ row: 2, id: priceId, usd: '99', tmt: '' }],
          expected: [{ id: priceId, usd: '10', tmt: '200' }],
        },
      },
    ],
  ];

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl } },
    });
    await prisma.$connect();

    helper = await createStaffPrincipal(prisma, 'HELPER');
    free = await createStaffPrincipal(prisma, 'FREE');

    brandId = (
      await prisma.brand.create({ data: { name: 'HelperTest Brand' } })
    ).id;
    colorId = (
      await prisma.color.create({
        data: { name: 'HelperTest Blue', hex: '#0000ab' },
      })
    ).id;
    rateId = (
      await prisma.dollarRate.create({
        data: { name: 'HelperTest', rate: 20 },
      })
    ).id;
    priceId = (
      await prisma.prices.create({
        data: { name: 'HelperTest Price', price: '10', priceInTmt: '200' },
      })
    ).id;
  }, 180_000);

  afterAll(async () => {
    await prisma.prices.deleteMany({ where: { id: priceId } });
    await prisma.dollarRate.deleteMany({ where: { id: rateId } });
    await prisma.color.deleteMany({ where: { id: colorId } });
    await prisma.brand.deleteMany({ where: { id: brandId } });
    await prisma.user.deleteMany({
      where: { id: { in: [helper.userId, free.userId] } },
    });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  it.each([
    '/api/brand',
    '/api/colors',
    '/api/prices',
    '/api/prices/rate',
    '/api/prices/brands',
    '/api/prices/categories',
    '/api/prices/stale',
  ])('lets a Helper read %s', async (url) => {
    const { status, body } = await call(helper.accessToken, 'GET', url);
    expect(status).toBe(200);
    expect(body.success).toBe(true);
  });

  it('refuses every Helper write with the code and changes nothing', async () => {
    const before = await snapshot();

    // Price changes, new brands and brand renames wait for approval
    // instead: see helper-approval-gate and helper-new-things.
    const forApproval = [
      'POST /api/brand',
      'PUT /api/brand',
      'POST /api/prices',
      'PUT /api/prices',
      'DELETE /api/prices',
    ];
    for (const [method, url, options] of writes().filter(
      ([m, u]) => !forApproval.includes(`${m} ${u}`),
    )) {
      const { status, body } = await call(
        helper.accessToken,
        method,
        url,
        options,
      );
      expect({ method, url, status, code: body.code }).toEqual({
        method,
        url,
        status: 403,
        code: 'HELPER_NEEDS_APPROVAL',
      });
    }

    expect(await snapshot()).toEqual(before);
  });

  it('still answers a customer with 401 and no Helper code', async () => {
    const before = await snapshot();

    for (const [method, url, options] of writes()) {
      const { status, body } = await call(
        free.accessToken,
        method,
        url,
        options,
      );
      expect({ method, url, status, code: body.code }).toEqual({
        method,
        url,
        status: 401,
        code: undefined,
      });
    }
    for (const url of ['/api/prices/brands', '/api/prices/categories']) {
      expect((await call(free.accessToken, 'GET', url)).status).toBe(401);
    }

    expect(await snapshot()).toEqual(before);
  });
});
