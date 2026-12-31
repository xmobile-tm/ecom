import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

// Ordering and cancelling would otherwise reach Slack and notify the admins.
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

/*
 * Every API route has to be classified here for the Helper role (a Helper sees
 * what an Admin sees but changes nothing yet). A new route fails the first test
 * until it is added to ADMIN_ROUTES or NOT_ADMIN_ROUTES.
 *
 * What a Helper gets, per method:
 *   read           200, the same as an Admin
 *   needsApproval  403 with code HELPER_NEEDS_APPROVAL
 *   forApproval    stored as a suggestion, nothing live changes (what exactly
 *                  is in helper-approval-gate)
 *   superuserOnly  401/403 without the code
 *   staffOnly      401/403 without the code (Admin and Superuser, not Helper)
 *   ownOnly        a Helper may write, to their own suggestions only: another
 *                  author's is NOT_FOUND and nothing changes
 */
type Rule =
  | 'read'
  | 'needsApproval'
  | 'forApproval'
  | 'superuserOnly'
  | 'staffOnly'
  | 'ownOnly';
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Rules = Partial<Record<Method, Rule>>;

const WRITE_METHODS: Method[] = ['POST', 'PUT', 'PATCH', 'DELETE'];

const SUPERUSER_CRUD: Rules = {
  GET: 'superuserOnly',
  POST: 'superuserOnly',
  PUT: 'superuserOnly',
  DELETE: 'superuserOnly',
};
const STAFF_CRUD: Rules = {
  GET: 'read',
  POST: 'needsApproval',
  PUT: 'needsApproval',
  DELETE: 'needsApproval',
};

// Keys are the file paths under src/pages/api without `.page.ts`.
const ADMIN_ROUTES: Record<string, Rules> = {
  // Products and their images (plan section 3).
  'product/index': {
    ...STAFF_CRUD,
    POST: 'forApproval',
    PUT: 'forApproval',
    DELETE: 'forApproval',
  },
  'product/deleted': { GET: 'read' },
  'product/restore': { POST: 'forApproval' },
  'product/move': { POST: 'forApproval' },
  localImage: { DELETE: 'needsApproval' },
  'product/admin-list': { GET: 'read' },
  'product/listing-rank': { GET: 'read', PUT: 'needsApproval' },
  'product/bulk': { GET: 'superuserOnly', POST: 'superuserOnly' },
  // Categories.
  category: {
    ...STAFF_CRUD,
    POST: 'forApproval',
    PUT: 'forApproval',
    DELETE: 'forApproval',
  },
  'category/hierarchy': { POST: 'forApproval' },
  // Brands.
  'brand/index': {
    ...STAFF_CRUD,
    POST: 'forApproval',
    PUT: 'forApproval',
    PATCH: 'needsApproval',
  },
  // Prices.
  'prices/index': {
    ...STAFF_CRUD,
    POST: 'forApproval',
    PUT: 'forApproval',
    DELETE: 'forApproval',
  },
  'prices/bulk': { POST: 'forApproval' },
  'prices/assign-rate': { PUT: 'needsApproval' },
  'prices/brands': { GET: 'read' },
  'prices/categories': { GET: 'read' },
  'prices/stale': { GET: 'read' },
  // Admin changes outside section 3.
  'prices/rate': STAFF_CRUD,
  'colors/index': STAFF_CRUD,
  'promo-banner': STAFF_CRUD,
  'product/recommended': { GET: 'read', PUT: 'needsApproval' },
  // Its GET is public.
  'mascot-config': { PUT: 'needsApproval' },
  'order/admin/index': { GET: 'read' },
  'order/admin/[id]': { GET: 'read', PUT: 'needsApproval' },
  'admin/analytics': { GET: 'read' },
  'admin/overview/index': { GET: 'read' },
  'admin/hidden-products/index': { GET: 'read' },
  // Approvals: a Helper sees only their own (approvals-read test).
  'approvals/index': { GET: 'read' },
  'approvals/counts': { GET: 'read' },
  'approvals/item': { GET: 'read' },
  'approvals/approve': { POST: 'needsApproval' },
  'approvals/reject': { POST: 'needsApproval' },
  'approvals/dismiss': { POST: 'needsApproval' },
  'approvals/bulk': { POST: 'needsApproval' },
  'approvals/own': { POST: 'ownOnly' },
  // Connected AI apps: not for Helpers at all.
  'mcp/grants': {
    GET: 'staffOnly',
    PATCH: 'needsApproval',
    DELETE: 'needsApproval',
  },
  // 2nd hand listings: staff only (contains IMEI and private phones).
  'admin/second-hand/index': { GET: 'staffOnly', POST: 'staffOnly' },
  'admin/second-hand/[id]/index': { PUT: 'staffOnly', DELETE: 'staffOnly' },
  'admin/second-hand/[id]/status': { PATCH: 'staffOnly' },
  // Superuser pages.
  'admin/users': { GET: 'superuserOnly', PATCH: 'superuserOnly' },
  'admin/activity/feed': { GET: 'superuserOnly' },
  'admin/activity/heatmap': { GET: 'superuserOnly' },
  'admin/activity/staff': { GET: 'superuserOnly' },
  'app-version': { PUT: 'superuserOnly' },
  'push-retry-config': { GET: 'superuserOnly', PUT: 'superuserOnly' },
  'notifications/failed': { GET: 'superuserOnly' },
  'server-logs/index': { GET: 'superuserOnly' },
  'server-logs/[filename]': { GET: 'superuserOnly' },
  'procurement/supplier': SUPERUSER_CRUD,
  'procurement/product': SUPERUSER_CRUD,
  'procurement/order/index': SUPERUSER_CRUD,
  'procurement/order/prices': SUPERUSER_CRUD,
  'procurement/order/quantities': SUPERUSER_CRUD,
};

// Routes with no admin action, and why.
const NOT_ADMIN_ROUTES: Record<string, string> = {
  cart: 'own cart',
  favorites: 'own favorites',
  'order/index': 'own orders',
  'order/[id]': 'own order',
  'guest/cart': 'guest shopping',
  'guest/migrate': 'guest shopping',
  'guest/order/index': 'guest shopping',
  'guest/order/[id]': 'guest shopping',
  'user/index': 'own account',
  'user/signin': 'own account',
  'user/signup': 'own account',
  'fcm/token': 'own devices',
  'notifications/index': 'own notifications',
  'notifications/count': 'own notifications',
  'notifications/mark-read': 'own notifications',
  events: 'analytics beacon',
  'product/feed': 'storefront read',
  'product/filters': 'storefront read',
  'product/new': 'storefront read',
  'product/slugs': 'storefront read',
  'second-hand/count': 'storefront read',
  'media/[...path]': 'public images',
  'approvals/image': 'a Helper sees only their own, see waiting-images',
  ping: 'health check',
  'ngrok-path': 'public read',
  'telekom/balance': 'public read',
  // The MCP protocol itself; who may connect is covered in the mcp tests.
  'mcp/index': 'AI client protocol',
  'mcp/oauth/approve': 'AI client protocol',
  'mcp/oauth/register': 'AI client protocol',
  'mcp/oauth/token': 'AI client protocol',
  'mcp/well-known/authorization-server': 'AI client protocol',
  'mcp/well-known/protected-resource': 'AI client protocol',
  // Chat is excluded: it belongs to another engineer. A Helper is refused chat
  // status changes by the shared auth (helper-product-routes test); message
  // read marks are still open to any signed-in account.
  'chat/group': 'chat (excluded)',
  'chat/message': 'chat (excluded)',
  'chat/notes': 'chat (excluded), staff only',
  'chat/orders': 'chat (excluded)',
  'chat/products': 'chat (excluded)',
  'chat/rating': 'chat (excluded), customers only',
  'chat/session': 'chat (excluded)',
  'chat/staff': 'chat (excluded), staff only',
};

const API_DIR = path.resolve(__dirname, '../../src/pages/api');

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;
type Principal = { userId: string; accessToken: string };
type Input = { query?: Record<string, string>; body?: object };

describe('Helper role across all API routes (integration)', () => {
  let prisma: PrismaClient;
  let helper: Principal;
  let admin: Principal;
  let buyer: Principal;
  let imageDir: string;
  let imagePath: string;
  let catalogProductId: string;
  const ids = {
    product: '',
    category: '',
    childCategory: '',
    brand: '',
    color: '',
    price: '',
    rate: 0,
    banner: '',
    order: '',
  };

  const call = async (
    route: string,
    who: Principal,
    method: RequestMethod,
    { query = {}, body }: Input = {},
  ) => {
    const { default: handler } = (await import(
      /* @vite-ignore */ path.join(API_DIR, `${route}.page.ts`)
    )) as { default: Handler };
    const { req, res } = createMocks({
      method,
      url: `/api/${route.replace(/\/index$/, '')}`,
      headers: { authorization: `Bearer ${who.accessToken}` },
      cookies: {},
      query,
      body: body as Record<string, unknown>,
    });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    const raw = res._getData();
    return {
      status: res._getStatusCode(),
      body: typeof raw === 'string' && raw ? JSON.parse(raw) : raw ?? {},
    };
  };

  // Real targets, so that a write which got through would show in the snapshot.
  const input = (route: string, method: Method): Input[] => {
    const inputs: Record<string, Partial<Record<Method, Input | Input[]>>> = {
      'product/index': {
        PUT: { query: { productId: ids.product } },
        DELETE: { query: { productId: ids.product } },
      },
      'product/restore': { POST: { body: { productId: ids.product } } },
      localImage: { DELETE: { query: { imgUrl: imagePath } } },
      'product/listing-rank': {
        GET: { query: { categoryId: ids.category } },
        PUT: {
          body: { categoryId: ids.category, productIds: [ids.product] },
        },
      },
      category: {
        PUT: { query: { categoryId: ids.category } },
        DELETE: { query: { categoryId: ids.category } },
      },
      'category/hierarchy': {
        POST: [
          {
            body: {
              action: 'setPopular',
              categoryId: ids.category,
              popular: true,
            },
          },
          {
            body: {
              action: 'setParent',
              categoryId: ids.childCategory,
              newPredecessorId: null,
            },
          },
          {
            body: {
              action: 'reorderSibling',
              categoryId: ids.category,
              direction: 'down',
            },
          },
        ],
      },
      'brand/index': {
        POST: { body: { name: 'RoleTest New Brand' } },
        PUT: { body: { id: ids.brand, name: 'RoleTest Renamed' } },
        PATCH: { body: { order: [ids.brand] } },
        DELETE: { query: { id: ids.brand } },
      },
      'prices/index': {
        POST: { body: { name: 'RoleTest New', price: '5' } },
        PUT: { body: { pricePairs: [{ id: ids.price, price: '99' }] } },
        DELETE: { query: { id: ids.price } },
      },
      'prices/bulk': {
        POST: {
          body: {
            dryRun: false,
            rows: [{ row: 2, id: ids.price, usd: '99', tmt: '990' }],
            expected: [{ id: ids.price, usd: '10', tmt: '200' }],
          },
        },
      },
      'product/move': {
        POST: {
          body: {
            productIds: [ids.product],
            categoryId: ids.childCategory,
          },
        },
      },
      'prices/assign-rate': {
        PUT: { body: { priceIds: [ids.price], rateId: ids.rate } },
      },
      'prices/rate': {
        POST: { body: { name: 'RoleTest New', rate: 30 } },
        PUT: { body: { id: ids.rate, rate: 40 } },
        DELETE: { body: { id: ids.rate } },
      },
      'colors/index': {
        POST: { body: { name: 'RoleTest New', hex: '#123456' } },
        PUT: { body: { colorPairs: [{ id: ids.color, name: 'RoleTest X' }] } },
        DELETE: { query: { id: ids.color } },
      },
      'promo-banner': {
        GET: { query: { all: 'true' } },
        PUT: { query: { id: ids.banner } },
        DELETE: { query: { id: ids.banner } },
      },
      'product/recommended': { PUT: { body: { productIds: [ids.product] } } },
      'approvals/item': { GET: { query: { itemType: 'product' } } },
      'order/admin/[id]': {
        GET: { query: { id: ids.order } },
        PUT: [
          {
            query: { id: ids.order, action: 'status' },
            body: { status: 'COMPLETED' },
          },
          {
            query: { id: ids.order, action: 'notes' },
            body: { adminNotes: 'from a helper' },
          },
          {
            query: { id: ids.order, action: 'delivery-price' },
            body: { deliveryPrice: 20 },
          },
        ],
      },
      'mcp/grants': {
        DELETE: { query: { all: 'true' } },
        PATCH: { query: { grantId: 'any' }, body: { scopes: ['catalog'] } },
      },
      'admin/users': {
        PATCH: { body: { userId: buyer?.userId, grade: 'ADMIN' } },
      },
      'app-version': {
        PUT: { body: { hardMinVersion: '9.0.0', softMinVersion: '9.0.0' } },
      },
    };
    const found = inputs[route]?.[method] ?? { body: {} };
    return Array.isArray(found) ? found : [found];
  };

  const casesWith = (...rules: Rule[]) =>
    Object.entries(ADMIN_ROUTES).flatMap(([route, methods]) =>
      (Object.entries(methods) as [Method, Rule][])
        .filter(([, rule]) => rules.includes(rule))
        .flatMap(([method]) =>
          input(route, method).map((args) => ({ route, method, args })),
        ),
    );

  // Every row of every table, so no write can slip past.
  const snapshot = async () => {
    const tables = await prisma.$queryRaw<{ name: string }[]>`
      SELECT tablename::text AS name FROM pg_tables
      WHERE schemaname = 'public' ORDER BY 1`;
    const rows: Record<string, unknown> = {};
    for (const { name } of tables) {
      rows[name] = await prisma.$queryRawUnsafe(
        `SELECT t::text AS row FROM "${name}" t ORDER BY 1`,
      );
    }
    return rows;
  };

  beforeAll(async () => {
    const { databaseUrl, catalog } = await prepareIntegrationWorker();
    catalogProductId = catalog.productId;
    imageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-role-'));
    imagePath = path.join(imageDir, 'kept.jpg');
    fs.writeFileSync(imagePath, 'image');
    vi.stubEnv('PRODUCT_IMAGES_DIR', imageDir);
    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl } },
    });
    await prisma.$connect();

    helper = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    buyer = await createStaffPrincipal(prisma, UserRole.FREE);

    const category = (suffix: string, predecessorId?: string) =>
      prisma.category.create({
        data: {
          name: `RoleTest ${suffix}`,
          slug: `role-test-${suffix}-${Date.now()}`,
          predecessorId,
        },
      });
    ids.category = (await category('parent')).id;
    ids.childCategory = (await category('child', ids.category)).id;
    ids.brand = (
      await prisma.brand.create({ data: { name: 'RoleTest Brand' } })
    ).id;
    ids.color = (
      await prisma.color.create({
        data: { name: 'RoleTest Blue', hex: '#0000cd' },
      })
    ).id;
    ids.rate = (
      await prisma.dollarRate.create({ data: { name: 'RoleTest', rate: 20 } })
    ).id;
    ids.price = (
      await prisma.prices.create({
        data: { name: 'RoleTest Price', price: '10', priceInTmt: '200' },
      })
    ).id;
    ids.product = (
      await prisma.product.create({
        data: {
          name: 'RoleTest Product',
          slug: `role-test-product-${Date.now()}`,
          categoryId: ids.category,
          imgUrls: [imagePath],
          cachedPrice: 10,
        },
      })
    ).id;
    ids.banner = (
      await prisma.promoBanner.create({
        data: {
          imgUrls: { default: 'https://example.test/banner.jpg' },
          sortOrder: 90,
        },
      })
    ).id;
    ids.order = (
      await prisma.userOrder.create({
        data: {
          orderNumber: `ORD-ROLE-${Date.now()}`,
          userId: buyer.userId,
          totalPrice: '50',
          deliveryAddress: 'Addr',
          deliveryPhone: '+99361000001',
        },
      })
    ).id;
  }, 180_000);

  afterAll(async () => {
    const userIds = [helper.userId, admin.userId, buyer.userId];
    await prisma.userOrder.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.cartItem.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.promoBanner.deleteMany({ where: { id: ids.banner } });
    await prisma.product.deleteMany({ where: { id: ids.product } });
    await prisma.category.deleteMany({
      where: { id: { in: [ids.childCategory, ids.category] } },
    });
    await prisma.prices.deleteMany({ where: { id: ids.price } });
    await prisma.dollarRate.deleteMany({ where: { id: ids.rate } });
    await prisma.color.deleteMany({ where: { id: ids.color } });
    await prisma.brand.deleteMany({ where: { id: ids.brand } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
    fs.rmSync(imageDir, { recursive: true, force: true });
  });

  it('has every API route classified, once', () => {
    const files = (fs.readdirSync(API_DIR, { recursive: true }) as string[])
      .map((file) => file.replace(/\\/g, '/'))
      .filter((file) => file.endsWith('.page.ts'))
      .map((file) => file.slice(0, -'.page.ts'.length))
      .sort();
    const classified = [
      ...Object.keys(ADMIN_ROUTES),
      ...Object.keys(NOT_ADMIN_ROUTES),
    ].sort();
    expect(classified).toEqual(files);
  });

  it('refuses every Helper write and changes nothing', async () => {
    const before = await snapshot();

    for (const { route, method, args } of casesWith('needsApproval')) {
      const { status, body } = await call(route, helper, method, args);
      expect({ route, method, args, status, code: body.code }).toEqual({
        route,
        method,
        args,
        status: 403,
        code: 'HELPER_NEEDS_APPROVAL',
      });
    }

    expect(await snapshot()).toEqual(before);
    expect(fs.existsSync(imagePath)).toBe(true);
  });

  it('changes nothing live for a write that waits for approval', async () => {
    const live = async () => {
      const rows = await snapshot();
      delete rows.Suggestion;
      delete rows.SuggestionLock;
      return rows;
    };
    const before = await live();

    for (const { route, method, args } of casesWith('forApproval')) {
      const { body } = await call(route, helper, method, args);
      expect({ route, method, args, success: body.success }).toEqual({
        route,
        method,
        args,
        success: false,
      });
    }

    expect(await live()).toEqual(before);
    await prisma.suggestion.deleteMany({
      where: { authorId: helper.userId },
    });
  });

  it('keeps Superuser-only and staff-only actions closed to a Helper', async () => {
    const before = await snapshot();

    for (const { route, method, args } of casesWith(
      'superuserOnly',
      'staffOnly',
    )) {
      const { status, body } = await call(route, helper, method, args);
      expect({
        route,
        method,
        refused: [401, 403].includes(status),
        code: body.code,
      }).toEqual({ route, method, refused: true, code: undefined });
    }

    expect(await snapshot()).toEqual(before);
  });

  it("lets a Helper act on their own suggestions, never another's", async () => {
    const { suggestChange } = await import('@/lib/suggestions/engine');
    const outcome = await suggestChange({
      author: { id: admin.userId, name: 'Somebody else' },
      action: 'brand.rename',
      itemType: 'brand',
      itemId: ids.brand,
      field: 'name',
      newValue: 'RoleTest Theirs',
    });
    if (outcome.ok === false) throw new Error(outcome.code);
    const { id } = outcome.suggestion;
    const before = await snapshot();

    for (const { route, method } of casesWith('ownOnly')) {
      for (const body of [
        { id, action: 'withdraw' },
        { id, action: 'correct', newValue: 'RoleTest Mine' },
      ]) {
        const answer = await call(route, helper, method, { body });
        expect({ status: answer.status, code: answer.body.code }).toEqual({
          status: 404,
          code: 'NOT_FOUND',
        });
        expect(answer.body.data?.card).toBeUndefined();
      }
    }

    expect(await snapshot()).toEqual(before);
    await prisma.suggestion.deleteMany({ where: { id } });
  });

  // Catches a new method added to a route that is already listed.
  it('lets no write method through that an admin route does not list', async () => {
    const before = await snapshot();

    for (const [route, methods] of Object.entries(ADMIN_ROUTES)) {
      for (const method of WRITE_METHODS.filter((m) => !methods[m])) {
        const { status } = await call(route, helper, method, { body: {} });
        expect({
          route,
          method,
          refused: [401, 403, 405].includes(status),
        }).toEqual({ route, method, refused: true });
      }
    }

    expect(await snapshot()).toEqual(before);
  });

  it('lets a Helper read whatever an Admin reads', async () => {
    for (const { route, method, args } of casesWith('read')) {
      const query = { ...args.query, adminPanel: '1' };
      const asAdmin = await call(route, admin, method, { query });
      const asHelper = await call(route, helper, method, { query });
      expect({
        route,
        admin: asAdmin.status,
        helper: asHelper.status,
      }).toEqual({ route, admin: 200, helper: 200 });
    }
  });

  it('lets a Helper shop and order like a customer, on their own things only', async () => {
    const productId = catalogProductId;
    const other = { query: { id: ids.order } };
    const buyerCartItem = await prisma.cartItem.create({
      data: { userId: buyer.userId, productId, quantity: 1 },
    });

    const added = await call('cart', helper, 'POST', {
      body: { productId, quantity: 2 },
    });
    expect(added.status).toBe(200);
    const cart = await call('cart', helper, 'GET');
    expect(cart.body.data).toEqual([
      expect.objectContaining({ userId: helper.userId, quantity: 2 }),
    ]);

    expect(
      (await call('favorites', helper, 'POST', { body: { productId } })).status,
    ).toBe(200);
    const favorites = await call('favorites', helper, 'GET', {
      query: { ids: 'true' },
    });
    expect(favorites.body.data).toEqual([productId]);

    const placed = await call('order/index', helper, 'POST', {
      body: { deliveryAddress: 'Addr', deliveryPhone: '+99361000001' },
    });
    expect(placed.status).toBe(200);
    expect(placed.body.data.userId).toBe(helper.userId);
    const list = await call('order/index', helper, 'GET');
    expect(list.body.data.orders.map((o: { id: string }) => o.id)).toEqual([
      placed.body.data.id,
    ]);

    const before = await snapshot();
    expect((await call('order/[id]', helper, 'GET', other)).status).toBe(403);
    const cancel = await call('order/[id]', helper, 'PUT', {
      query: { id: ids.order, action: 'cancel' },
      body: {},
    });
    expect(cancel.body.success).toBe(false);
    const edit = await call('cart', helper, 'PUT', {
      body: { id: buyerCartItem.id, quantity: 9 },
    });
    expect(edit.status).toBe(404);
    const remove = await call('cart', helper, 'DELETE', {
      body: { id: buyerCartItem.id },
    });
    expect(remove.body.success).toBe(false);
    expect(await snapshot()).toEqual(before);
  });
});
