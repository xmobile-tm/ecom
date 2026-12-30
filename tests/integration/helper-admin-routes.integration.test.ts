import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks, RequestMethod } from 'node-mocks-http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

// Cancelling and ordering would otherwise reach Slack and notify the admins.
vi.mock('@/pages/api/order/utils/slackNotifications', () => ({
  notifyOrderCancelledByUser: vi.fn(async () => {}),
  notifyOrderCreated: vi.fn(async () => {}),
  notifyOrderStatusUpdated: vi.fn(async () => {}),
}));
vi.mock('@/ws-server/lib/utils', () => ({
  createNotificationsForAdmins: vi.fn(async () => []),
  createNotificationForDeliveryPriceUpdate: vi.fn(async () => null),
  createNotificationForOrderStatusUpdate: vi.fn(async () => null),
  sendNotificationToWebSocketServer: vi.fn(),
}));

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;
type Principal = { userId: string; accessToken: string };

const ROUTES = {
  orders: () => import('@/pages/api/order/index.page'),
  order: () => import('@/pages/api/order/[id].page'),
  adminOrders: () => import('@/pages/api/order/admin/index.page'),
  adminOrder: () => import('@/pages/api/order/admin/[id].page'),
  analytics: () => import('@/pages/api/admin/analytics.page'),
  overview: () => import('@/pages/api/admin/overview/index.page'),
  hidden: () => import('@/pages/api/admin/hidden-products/index.page'),
  hierarchy: () => import('@/pages/api/category/hierarchy.page'),
};

describe('Helper on the order, dashboard and hierarchy routes (integration)', () => {
  let prisma: PrismaClient;
  let productId: string;
  let helper: Principal;
  let admin: Principal;
  let buyer: Principal;
  let buyerOrderId: string;
  let helperOrderId: string;
  let sessionId: string;
  let categoryIds: string[];

  const call = async (
    route: keyof typeof ROUTES,
    who: Principal,
    method: RequestMethod = 'GET',
    {
      body,
      query = {},
    }: { body?: object; query?: Record<string, string> } = {},
  ) => {
    const handler = (await ROUTES[route]()).default as Handler;
    const { req, res } = createMocks({
      method,
      headers: { authorization: `Bearer ${who.accessToken}` },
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
    orders: await prisma.userOrder.findMany({
      include: { items: true },
      orderBy: { id: 'asc' },
    }),
    categories: await prisma.category.findMany({ orderBy: { id: 'asc' } }),
  });

  const chatSnapshot = () =>
    prisma.chatSession.findUnique({
      where: { id: sessionId },
      include: { messages: true },
    });

  // Each would succeed for an Admin, so an unchanged database means the gate
  // stopped it.
  const writes = (): Parameters<typeof call>[] => {
    const who = helper;
    const order = (action: string, body: object): Parameters<typeof call> => [
      'adminOrder',
      who,
      'PUT',
      { query: { id: buyerOrderId, action }, body },
    ];
    const hierarchy = (body: object): Parameters<typeof call> => [
      'hierarchy',
      who,
      'POST',
      { body },
    ];
    const [first, second] = categoryIds;
    return [
      order('status', { status: 'COMPLETED' }),
      order('notes', { adminNotes: 'from a helper' }),
      order('delivery-price', { deliveryPrice: 20 }),
      hierarchy({
        action: 'reorderSibling',
        categoryId: second,
        direction: 'up',
      }),
      hierarchy({
        action: 'setParent',
        categoryId: second,
        newPredecessorId: first,
      }),
      hierarchy({ action: 'setPopular', categoryId: first, popular: true }),
    ];
  };

  const createOrderFor = async (userId: string, orderNumber: string) =>
    (
      await prisma.userOrder.create({
        data: {
          orderNumber,
          userId,
          totalPrice: '50',
          deliveryAddress: 'Addr',
          deliveryPhone: '+99361000001',
          items: {
            create: [
              {
                quantity: 1,
                productName: '{"en":"P"}',
                productPrice: '50',
                productId,
              },
            ],
          },
        },
      })
    ).id;

  beforeAll(async () => {
    const { databaseUrl, catalog } = await prepareIntegrationWorker();
    productId = catalog.productId;
    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl } },
    });
    await prisma.$connect();

    helper = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    buyer = await createStaffPrincipal(prisma, UserRole.FREE);

    buyerOrderId = await createOrderFor(buyer.userId, `ORD-HB-${Date.now()}`);
    helperOrderId = await createOrderFor(helper.userId, `ORD-HH-${Date.now()}`);

    sessionId = (
      await prisma.chatSession.create({
        data: {
          status: 'PENDING',
          users: { connect: { id: buyer.userId } },
          messages: {
            create: {
              senderId: buyer.userId,
              senderRole: 'FREE',
              content: 'Waiting for an answer',
            },
          },
        },
      })
    ).id;

    categoryIds = [];
    for (const [i, name] of ['HelperHier A', 'HelperHier B'].entries()) {
      const category = await prisma.category.create({
        data: { name, slug: `helper-hier-${i}-${Date.now()}`, sortOrder: i },
      });
      categoryIds.push(category.id);
    }
  }, 180_000);

  afterAll(async () => {
    const userIds = [helper.userId, admin.userId, buyer.userId];
    await prisma.userOrder.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.chatSession.deleteMany({ where: { id: sessionId } });
    await prisma.category.deleteMany({ where: { id: { in: categoryIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  it('shows a Helper the admin order list and any order', async () => {
    const list = await call('adminOrders', helper);
    expect(list.status).toBe(200);
    expect(list.body.data.orders.map((o: { id: string }) => o.id)).toEqual(
      expect.arrayContaining([buyerOrderId, helperOrderId]),
    );

    const one = await call('adminOrder', helper, 'GET', {
      query: { id: buyerOrderId },
    });
    expect(one.status).toBe(200);
    expect(one.body.data.user.id).toBe(buyer.userId);
  });

  it('gives a Helper the Admin view of the dashboards, without chat writes', async () => {
    const chatBefore = await chatSnapshot();

    for (const route of ['analytics', 'overview', 'hidden'] as const) {
      const { status, body } = await call(route, helper);
      expect({ route, status, success: body.success }).toEqual({
        route,
        status: 200,
        success: true,
      });
    }

    const widgetIds = async (who: Principal) =>
      (
        await call('analytics', who, 'GET', {
          query: { widgets: 'kpi_revenue,kpi_visitors' },
        })
      ).body.data.widgets.map((w: { id: string }) => w.id);
    expect(await widgetIds(helper)).toEqual(await widgetIds(admin));
    expect(await widgetIds(helper)).toEqual(['kpi_visitors']);

    expect(await chatSnapshot()).toEqual(chatBefore);
  });

  it('refuses every Helper write with the code and changes nothing', async () => {
    const before = await snapshot();

    for (const args of writes()) {
      const { status, body } = await call(...args);
      // Category tree changes wait for approval (202, or 400 when the
      // category already is that way); the rest is refused outright.
      const expected =
        args[0] === 'hierarchy'
          ? { success: false }
          : { status: 403, code: 'HELPER_NEEDS_APPROVAL' };
      expect({ args: args[3], status, ...body }).toMatchObject({
        args: args[3],
        ...expected,
      });
    }

    expect(await snapshot()).toEqual(before);
  });

  it('keeps refusing a customer as before', async () => {
    const before = await snapshot();

    for (const [route, , method, options] of writes()) {
      const { status, body } = await call(route, buyer, method, options);
      expect({ options, status, code: body.code }).toEqual({
        options,
        status: 401,
        code: undefined,
      });
    }
    expect((await call('adminOrders', buyer)).status).toBe(401);
    expect((await call('analytics', buyer)).status).toBe(403);
    expect((await call('overview', buyer)).status).toBe(403);
    expect((await call('hidden', buyer)).status).toBe(403);

    expect(await snapshot()).toEqual(before);
  });

  it('treats a Helper as a customer on the customer order routes', async () => {
    const list = await call('orders', helper);
    expect(list.body.data.orders.map((o: { id: string }) => o.id)).toEqual([
      helperOrderId,
    ]);

    const before = await snapshot();
    const other = { query: { id: buyerOrderId } };
    expect((await call('order', helper, 'GET', other)).status).toBe(403);
    const refused = await call('order', helper, 'PUT', {
      query: { id: buyerOrderId, action: 'cancel' },
      body: {},
    });
    expect(refused.body.success).toBe(false);
    expect(await snapshot()).toEqual(before);

    const own = { query: { id: helperOrderId } };
    expect((await call('order', helper, 'GET', own)).status).toBe(200);
    const cancelled = await call('order', helper, 'PUT', {
      query: { id: helperOrderId, action: 'cancel' },
      body: {},
    });
    expect(cancelled.body.data.status).toBe('USER_CANCELLED');

    await prisma.cartItem.create({
      data: { userId: helper.userId, productId, quantity: 1 },
    });
    const placed = await call('orders', helper, 'POST', {
      body: { deliveryAddress: 'Addr', deliveryPhone: '+99361000001' },
    });
    expect(placed.status).toBe(200);
    expect(placed.body.data.userId).toBe(helper.userId);
  });
});
