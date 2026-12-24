import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { createMocks, RequestMethod } from 'node-mocks-http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;
type Principal = { userId: string; accessToken: string };

const ROUTES = {
  product: () => import('@/pages/api/product/index.page'),
  feed: () => import('@/pages/api/product/feed.page'),
  filters: () => import('@/pages/api/product/filters.page'),
  productBulk: () => import('@/pages/api/product/bulk.page'),
  adminList: () => import('@/pages/api/product/admin-list.page'),
  listingRank: () => import('@/pages/api/product/listing-rank.page'),
  recommended: () => import('@/pages/api/product/recommended.page'),
  category: () => import('@/pages/api/category.page'),
  pricesBulk: () => import('@/pages/api/prices/bulk.page'),
  stale: () => import('@/pages/api/prices/stale.page'),
  banner: () => import('@/pages/api/promo-banner.page'),
  localImage: () => import('@/pages/api/localImage.page'),
  users: () => import('@/pages/api/admin/users.page'),
  activityFeed: () => import('@/pages/api/admin/activity/feed.page'),
  activityHeatmap: () => import('@/pages/api/admin/activity/heatmap.page'),
  activityStaff: () => import('@/pages/api/admin/activity/staff.page'),
  appVersion: () => import('@/pages/api/app-version.page'),
  pushRetry: () => import('@/pages/api/push-retry-config.page'),
  failed: () => import('@/pages/api/notifications/failed.page'),
  logs: () => import('@/pages/api/server-logs/index.page'),
  logFile: () => import('@/pages/api/server-logs/[filename].page'),
  supplier: () => import('@/pages/api/procurement/supplier.page'),
  procProduct: () => import('@/pages/api/procurement/product.page'),
  procOrder: () => import('@/pages/api/procurement/order/index.page'),
  procPrices: () => import('@/pages/api/procurement/order/prices.page'),
  procQuantities: () => import('@/pages/api/procurement/order/quantities.page'),
  cart: () => import('@/pages/api/cart.page'),
  favorites: () => import('@/pages/api/favorites.page'),
  fcmToken: () => import('@/pages/api/fcm/token.page'),
  notifications: () => import('@/pages/api/notifications/index.page'),
  notificationCount: () => import('@/pages/api/notifications/count.page'),
  user: () => import('@/pages/api/user/index.page'),
  chatSession: () => import('@/pages/api/chat/session.page'),
};

type Route = keyof typeof ROUTES;

describe('Helper on the product, chat status and remaining routes (integration)', () => {
  let prisma: PrismaClient;
  let helper: Principal;
  let admin: Principal;
  let superuser: Principal;
  let buyer: Principal;
  let categoryId: string;
  let shownId: string;
  let hiddenId: string;
  let sessionId: string;
  const name = `HelperHidden-${Date.now()}`;

  const call = async (
    route: Route,
    {
      who,
      method = 'GET',
      url,
      query = {},
      body,
      headers,
      cookies,
    }: {
      who?: Principal;
      method?: RequestMethod;
      url?: string;
      query?: Record<string, string>;
      body?: object;
      headers?: Record<string, string>;
      cookies?: Record<string, string>;
    } = {},
  ) => {
    const handler = (await ROUTES[route]()).default as Handler;
    const { req, res } = createMocks({
      method,
      url,
      headers: {
        ...(who ? { authorization: `Bearer ${who.accessToken}` } : {}),
        ...headers,
      },
      cookies: cookies ?? {},
      body: body as Record<string, unknown>,
      query,
    });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    const raw = res._getData();
    return {
      status: res._getStatusCode(),
      body: typeof raw === 'string' && raw ? JSON.parse(raw) : raw,
    };
  };

  const catalog = async () => ({
    products: await prisma.product.findMany({ orderBy: { id: 'asc' } }),
    categories: await prisma.category.findMany({ orderBy: { id: 'asc' } }),
    banners: await prisma.promoBanner.findMany({ orderBy: { id: 'asc' } }),
  });

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl } },
    });
    await prisma.$connect();

    helper = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    superuser = await createStaffPrincipal(prisma, UserRole.SUPERUSER);
    buyer = await createStaffPrincipal(prisma, UserRole.FREE);

    categoryId = (
      await prisma.category.create({
        data: { name: 'HelperProducts', slug: `helper-products-${Date.now()}` },
      })
    ).id;
    const create = async (suffix: string, imgUrls: string[]) =>
      (
        await prisma.product.create({
          data: {
            name: `${name} ${suffix}`,
            slug: `${name}-${suffix}`.toLowerCase(),
            categoryId,
            imgUrls,
            cachedPrice: 10,
          },
        })
      ).id;
    shownId = await create('shown', ['https://example.test/a.jpg']);
    hiddenId = await create('hidden', []);

    sessionId = (
      await prisma.chatSession.create({
        data: {
          status: 'ACTIVE',
          users: { connect: { id: buyer.userId } },
        },
      })
    ).id;
  }, 180_000);

  afterAll(async () => {
    await prisma.chatSession.deleteMany({ where: { id: sessionId } });
    await prisma.product.deleteMany({
      where: { id: { in: [shownId, hiddenId] } },
    });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.user.deleteMany({
      where: {
        id: {
          in: [helper, admin, superuser, buyer].map(({ userId }) => userId),
        },
      },
    });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  // [listing ids, count, filters total, feed ids] as one caller sees them.
  const views = async (who: Principal, extra: Record<string, string> = {}) => {
    const query = { categoryIds: categoryId, ...extra };
    const list = await call('product', { who, query });
    const count = await call('product', {
      who,
      query: { ...query, count: 'true' },
    });
    const filters = await call('filters', { who, query });
    const feed = await call('feed', {
      who,
      query: { anchorCategoryId: categoryId, ...extra },
    });
    const own = (items: { id: string }[]) =>
      items
        .map(({ id }) => id)
        .filter((id) => id === shownId || id === hiddenId)
        .sort();
    return {
      list: own(list.body.data),
      count: count.body.data,
      total: filters.body.data.total,
      feed: own(feed.body.data.products),
    };
  };

  const customerView = () => ({
    list: [shownId],
    count: 1,
    total: 1,
    feed: [shownId],
  });
  const staffView = () => ({
    list: [shownId, hiddenId].sort(),
    count: 2,
    total: 2,
    feed: [shownId, hiddenId].sort(),
  });

  it('gives a Helper the customer view on the shop', async () => {
    expect(await views(helper)).toEqual(customerView());
    expect(await views(admin)).toEqual(staffView());
  });

  it('gives a Helper the Admin view when the admin panel asks', async () => {
    expect(await views(helper, { adminPanel: '1' })).toEqual(staffView());
  });

  it('does not let a customer widen the view with the panel flag', async () => {
    expect(await views(buyer, { adminPanel: '1' })).toEqual(customerView());
  });

  it('lets a Helper read the admin catalog routes', async () => {
    const reads: [Route, Record<string, string>][] = [
      ['adminList', {}],
      ['listingRank', { categoryId }],
      ['recommended', {}],
      ['stale', {}],
      ['banner', { all: 'true' }],
    ];
    for (const [route, query] of reads) {
      const { status } = await call(route, { who: helper, query });
      expect([route, status]).toEqual([route, 200]);
    }
  });

  it('refuses every Helper catalog write with the coded 403', async () => {
    const before = await catalog();
    const writes: [Route, RequestMethod, Record<string, string>][] = [
      ['product', 'POST', {}],
      ['product', 'PUT', { productId: shownId }],
      ['product', 'DELETE', { productId: shownId }],
      ['category', 'POST', {}],
      ['category', 'PUT', { categoryId }],
      ['category', 'DELETE', { categoryId }],
      ['pricesBulk', 'POST', {}],
      ['listingRank', 'PUT', {}],
      ['recommended', 'PUT', {}],
      ['banner', 'POST', {}],
      ['banner', 'PUT', { id: 'any' }],
      ['banner', 'DELETE', { id: 'any' }],
      ['localImage', 'DELETE', { imgUrl: 'any.jpg' }],
    ];
    for (const [route, method, query] of writes) {
      const { status, body } = await call(route, {
        who: helper,
        method,
        query,
        body: { productIds: [shownId] },
      });
      expect([route, method, status, body.code]).toEqual([
        route,
        method,
        403,
        'HELPER_NEEDS_APPROVAL',
      ]);
    }
    expect(await catalog()).toEqual(before);
  });

  it('keeps Superuser-only routes closed to a Helper', async () => {
    const closed: [Route, RequestMethod][] = [
      ['users', 'GET'],
      ['users', 'PATCH'],
      ['activityFeed', 'GET'],
      ['activityHeatmap', 'GET'],
      ['activityStaff', 'GET'],
      ['appVersion', 'PUT'],
      ['pushRetry', 'GET'],
      ['pushRetry', 'PUT'],
      ['failed', 'GET'],
      ['logs', 'GET'],
      ['logFile', 'GET'],
      ['productBulk', 'GET'],
      ['productBulk', 'POST'],
      ['supplier', 'GET'],
      ['supplier', 'POST'],
      ['procProduct', 'GET'],
      ['procProduct', 'DELETE'],
      ['procOrder', 'GET'],
      ['procOrder', 'POST'],
      ['procPrices', 'GET'],
      ['procPrices', 'PUT'],
      ['procQuantities', 'GET'],
      ['procQuantities', 'POST'],
    ];
    for (const [route, method] of closed) {
      const { status } = await call(route, { who: helper, method, body: {} });
      expect([route, method, [401, 403].includes(status)]).toEqual([
        route,
        method,
        true,
      ]);
    }
  });

  it('keeps the customer routes working for a Helper', async () => {
    const open: Route[] = [
      'cart',
      'favorites',
      'fcmToken',
      'notifications',
      'notificationCount',
    ];
    for (const route of open) {
      const { status } = await call(route, { who: helper });
      expect([route, status]).toEqual([route, 200]);
    }

    // The account route reads who is signed in from the refresh cookie.
    const { generateTokens } = await import('@/pages/api/utils/tokenUtils');
    const { AUTH_REFRESH_COOKIE_NAME } = await import('@/pages/lib/constants');
    const me = await call('user', {
      who: helper,
      cookies: {
        [AUTH_REFRESH_COOKIE_NAME]: generateTokens(
          helper.userId,
          UserRole.HELPER,
        ).refreshToken,
      },
    });
    expect([me.status, me.body.data.user.grade]).toEqual([200, 'HELPER']);
  });

  const patchChat = (who: Principal | undefined, url: string, rest = {}) =>
    call('chatSession', {
      who,
      method: 'PATCH',
      url,
      body: { chatStatus: 'CLOSED', sessionId },
      ...rest,
    });

  const chatStatus = async () =>
    (await prisma.chatSession.findUnique({ where: { id: sessionId } }))?.status;

  it('refuses a Helper closing a chat, however the address is written', async () => {
    for (const url of [
      '/api/chat/session',
      '/api/chat/session/',
      '/api/chat/session?x=1',
      '/api/chat/%73ession',
      '/api/chat/session#x',
      '/_next/data/development/ru/api/chat/session.json',
    ]) {
      const { status, body } = await patchChat(helper, url);
      expect([url, status, body.code]).toEqual([
        url,
        403,
        'HELPER_NEEDS_APPROVAL',
      ]);
    }
    expect(await chatStatus()).toBe('ACTIVE');
  });

  it('refuses it when the access token has expired too', async () => {
    const expired = jwt.sign(
      { userId: helper.userId, grade: UserRole.HELPER },
      process.env.ACCESS_TOKEN_SECRET!,
      { expiresIn: -10 },
    );
    const { generateTokens } = await import('@/pages/api/utils/tokenUtils');
    const { AUTH_REFRESH_COOKIE_NAME } = await import('@/pages/lib/constants');
    const { status, body } = await patchChat(undefined, '/api/chat/session', {
      headers: { authorization: `Bearer ${expired}` },
      cookies: {
        [AUTH_REFRESH_COOKIE_NAME]: generateTokens(
          helper.userId,
          UserRole.HELPER,
        ).refreshToken,
      },
    });

    expect([status, body.code]).toEqual([403, 'HELPER_NEEDS_APPROVAL']);
    expect(await chatStatus()).toBe('ACTIVE');
  });

  it('leaves the rest of the chat route as it was', async () => {
    const url = '/api/chat/session';
    const read = await call('chatSession', { who: helper, url });
    expect([read.status, read.body.code]).toEqual([403, undefined]);

    const customer = await patchChat(buyer, url);
    expect([customer.status, customer.body.code]).toEqual([403, undefined]);

    expect((await patchChat(admin, url)).status).toBe(200);
    expect(await chatStatus()).toBe('CLOSED');
  });
});
