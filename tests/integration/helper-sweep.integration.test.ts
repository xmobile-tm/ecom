/*
 * Plan section 8, test 6: every action of the section 3 table, by every server
 * route that can do it, tried as a Helper. Each is answered "sent for
 * approval" (or refused), and neither a live table nor a public picture changes.
 * AI apps, the other way in, are closed to Helpers in mcp.integration.test.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { createMocks, RequestMethod } from 'node-mocks-http';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

// Nothing here may reach Slack or a phone, whatever goes wrong.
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

const ROUTES = {
  product: () => import('@/pages/api/product/index.page'),
  'product/move': () => import('@/pages/api/product/move.page'),
  'product/restore': () => import('@/pages/api/product/restore.page'),
  'product/bulk': () => import('@/pages/api/product/bulk.page'),
  localImage: () => import('@/pages/api/localImage.page'),
  prices: () => import('@/pages/api/prices/index.page'),
  'prices/bulk': () => import('@/pages/api/prices/bulk.page'),
  category: () => import('@/pages/api/category.page'),
  'category/hierarchy': () => import('@/pages/api/category/hierarchy.page'),
  brand: () => import('@/pages/api/brand/index.page'),
};

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;

type Request = {
  route: keyof typeof ROUTES;
  method: RequestMethod;
  query?: Record<string, string>;
  body?: object;
  /** Sent as the admin screens send it, multipart. */
  form?: Record<string, string>;
  /** The names of the form's picture fields. */
  files?: string[];
};

type Case = Request & {
  what: string;
  /** The actions that wait afterwards, or why the request was turned away. */
  expected: string[] | { status: number; code?: string };
};

const BOUNDARY = 'helpersweep';
const RUN = `sweep${Date.now()}`;
const PASTED = 'https://example.com/pasted.jpg';

describe('Every section 3 action as a Helper (integration)', () => {
  let prisma: PrismaClient;
  let root: string;
  let jpeg: Buffer;
  /** Helpers whose token was minted while they were still an Admin. */
  let fresh: Record<string, string>;
  let expired: { headers: Record<string, string>; cookie: string };
  let cookieName: string;
  let userId: string;
  let rateId: number | undefined;
  let cases: Case[];
  const revalidate = vi.fn().mockResolvedValue(undefined);

  const json = (value: unknown) => JSON.stringify(value);

  const multipart = (
    fields: Record<string, string>,
    files: string[],
  ): Buffer => {
    const head = (rest: string) =>
      Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; ${rest}`);
    return Buffer.concat([
      ...Object.entries(fields).flatMap(([name, value]) => [
        head(`name="${name}"\r\n\r\n${value}\r\n`),
      ]),
      ...files.flatMap((name) => [
        head(
          `name="${name}"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
        ),
        jpeg,
        Buffer.from('\r\n'),
      ]),
      Buffer.from(`--${BOUNDARY}--\r\n`),
    ]);
  };

  const send = async (
    { route, method, query = {}, body, form, files = [] }: Request,
    session: { headers: Record<string, string>; cookie?: string },
  ) => {
    const handler = (await ROUTES[route]()).default as Handler;
    const cookies = session.cookie ? { [cookieName]: session.cookie } : {};
    const { req: mock, res } = createMocks({
      method,
      url: `/api/${route}`,
      query,
      body: body as Record<string, unknown>,
      cookies,
      headers: {
        ...session.headers,
        ...(form
          ? { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` }
          : {}),
      },
    });
    Object.assign(res, { revalidate });
    const req = form
      ? Object.assign(Readable.from(multipart(form, files)), {
          url: mock.url,
          method,
          headers: mock.headers,
          query: mock.query,
          cookies,
        })
      : mock;
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    const raw = res._getData() as string;
    return { status: res._getStatusCode(), body: JSON.parse(raw) };
  };

  /** Every row of every live table, and every byte the public can be served. */
  const live = async () => {
    const tables = await prisma.$queryRaw<{ name: string }[]>`
      SELECT tablename::text AS name FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename NOT IN ('Suggestion', 'SuggestionLock')
        AND tablename NOT LIKE '\\_Suggestion%'
      ORDER BY 1`;
    const rows: Record<string, unknown> = {};
    // eslint-disable-next-line no-restricted-syntax
    for (const { name } of tables) {
      // eslint-disable-next-line no-await-in-loop
      rows[name] = await prisma.$queryRawUnsafe(
        `SELECT t::text AS row FROM "${name}" t ORDER BY 1`,
      );
    }
    const media = (
      fs.readdirSync(path.join(root, 'public'), {
        recursive: true,
      }) as string[]
    )
      .sort()
      .map((file) => {
        const full = path.join(root, 'public', file);
        return fs.statSync(full).isDirectory()
          ? file
          : `${file} ${crypto
              .createHash('sha1')
              .update(fs.readFileSync(full))
              .digest('hex')}`;
      });
    return { rows, media };
  };

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-sweep-'));
    const dir = (name: string) => {
      const made = path.join(root, 'public', name);
      fs.mkdirSync(made, { recursive: true });
      return made;
    };
    const productsDir = dir('products');
    const categoriesDir = dir('categories');
    vi.stubEnv('PRODUCT_IMAGES_DIR', productsDir);
    vi.stubEnv('CATEGORY_IMAGES_DIR', categoriesDir);
    vi.stubEnv('BANNER_IMAGES_DIR', dir('banners'));
    vi.stubEnv('COMPRESSED_PRODUCT_IMAGES_DIR', dir('compressed'));
    vi.stubEnv('WAITING_IMAGES_DIR', path.join(root, 'waiting'));

    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    jpeg = await sharp({
      create: { width: 300, height: 200, channels: 3, background: '#a00' },
    })
      .jpeg()
      .toBuffer();
    const file = (folder: string, name: string) => {
      const made = path.join(folder, `${RUN}-${name}.jpg`);
      fs.writeFileSync(made, jpeg);
      return made;
    };
    const first = file(productsDir, 'first');
    const second = file(productsDir, 'second');
    const categoryPicture = file(categoriesDir, 'category');

    // A Helper who was an Admin when they signed in: the token still says so.
    const demoted = await createStaffPrincipal(prisma, UserRole.ADMIN);
    userId = demoted.userId;
    await prisma.user.update({
      where: { id: userId },
      data: { grade: UserRole.HELPER },
    });
    fresh = { authorization: `Bearer ${demoted.accessToken}` };
    const sign = (secret: string, expiresIn: number) =>
      jwt.sign({ userId, grade: 'ADMIN' }, secret, { expiresIn });
    expired = {
      headers: {
        authorization: `Bearer ${sign(process.env.ACCESS_TOKEN_SECRET!, -10)}`,
      },
      cookie: sign(process.env.REFRESH_TOKEN_SECRET!, 600),
    };
    cookieName = (await import('@/pages/lib/constants'))
      .AUTH_REFRESH_COOKIE_NAME;

    // So that new dollars have a manat figure to wait for.
    if (!(await prisma.dollarRate.findFirst({ where: { isDefault: true } }))) {
      rateId = (
        await prisma.dollarRate.create({
          data: { name: RUN, rate: 20, isDefault: true },
        })
      ).id;
    }
    const brand = await prisma.brand.create({
      data: { name: `${RUN} Brand` },
    });
    const category = (name: string, data: object = {}) =>
      prisma.category.create({
        data: {
          name: json({ en: `${RUN} ${name}` }),
          slug: `${RUN}-${name}`.toLowerCase(),
          ...data,
        },
      });
    const top = await category('Top', {
      sortOrder: 0,
      imgUrl: categoryPicture,
    });
    const next = await category('Next', { sortOrder: 1 });
    const child = await category('Child', { predecessorId: top.id });
    const price = (name: string, data: object = {}) =>
      prisma.prices.create({
        data: {
          name: `${RUN} ${name}`,
          price: '10',
          priceInTmt: '200',
          displayPriceTmt: '200',
          categoryId: child.id,
          ...data,
        },
      });
    const owned = await price('Owned');
    const free = await price('Free');
    const product = (name: string, data: object = {}) =>
      prisma.product.create({
        data: {
          name: json({ en: `${RUN} ${name}` }),
          slug: `${RUN}-${name}`.toLowerCase(),
          categoryId: child.id,
          brandId: brand.id,
          ...data,
        },
      });
    const one = await product('One', {
      price: `[${owned.id}]`,
      imgUrls: [first, second],
      cachedPrice: 200,
    });
    await prisma.prices.update({
      where: { id: owned.id },
      data: { productId: one.id },
    });
    const two = await product('Two', { imgUrls: [second] });
    const deleted = await product('Deleted', { deletedAt: new Date() });

    const sent = (what: string, request: Request, ...expected: string[]) => ({
      what,
      ...request,
      expected,
    });
    const productForm = (
      what: string,
      form: Record<string, string>,
      expected: string[],
      files: string[] = [],
    ) =>
      sent(
        what,
        {
          route: 'product',
          method: 'PUT',
          query: { productId: one.id },
          form,
          files,
        },
        ...expected,
      );
    const newProduct = (
      what: string,
      form: Record<string, string>,
      expected: string[],
      files: string[] = [],
    ) =>
      sent(
        what,
        {
          route: 'product',
          method: 'POST',
          form: {
            name: json({ en: `${RUN} New` }),
            categoryId: child.id,
            brandId: brand.id,
            ...form,
          },
          files,
        },
        ...expected,
      );
    const categoryForm = (
      what: string,
      form: Record<string, string>,
      expected: string[],
      files: string[] = [],
    ) =>
      sent(
        what,
        {
          route: 'category',
          method: 'PUT',
          query: { categoryId: top.id },
          form,
          files,
        },
        ...expected,
      );
    const newCategory = (
      what: string,
      form: Record<string, string>,
      expected: string[],
      files: string[] = [],
    ) =>
      sent(
        what,
        {
          route: 'category',
          method: 'POST',
          form: { name: json({ en: `${RUN} Newer` }), ...form },
          files,
        },
        ...expected,
      );
    const hierarchy = (what: string, body: object, expected: string) =>
      sent(
        what,
        { route: 'category/hierarchy', method: 'POST', body },
        expected,
      );
    const pair = (
      what: string,
      data: object,
      expected: string,
      id = owned.id,
    ) =>
      sent(
        what,
        {
          route: 'prices',
          method: 'PUT',
          body: { pricePairs: [{ id, ...data }] },
        },
        expected,
      );
    const move = (what: string, productIds: string[]) =>
      sent(
        what,
        {
          route: 'product/move',
          method: 'POST',
          body: { productIds, categoryId: next.id },
        },
        ...productIds.map(() => 'product.category'),
      );
    const sheet = {
      rows: [{ row: 2, id: free.id, usd: '11', tmt: '220' }],
      expected: [{ id: free.id, usd: '10', tmt: '200' }],
    };
    const needsApproval = { status: 403, code: 'HELPER_NEEDS_APPROVAL' };

    cases = [
      // Products.
      newProduct('create', {}, ['product.create']),
      newProduct(
        'create with an upload',
        {},
        ['product.create', 'product.images'],
        ['imageUrl0'],
      ),
      newProduct('create with a link', { imageUrls: json([PASTED]) }, [
        'product.create',
        'product.images',
      ]),
      productForm('edit the name', { name: json({ en: 'Other' }) }, [
        'product.edit',
      ]),
      productForm(
        'edit the brand, tags and videos',
        {
          tags: json(['new tag']),
          videoUrls: json(['https://example.com/v.mp4']),
        },
        ['product.edit', 'product.edit'],
      ),
      productForm('edit the base price', { price: `[${free.id}]` }, [
        'product.edit',
      ]),
      productForm(
        'edit the description',
        { description: json({ en: 'Words' }) },
        ['product.description'],
      ),
      productForm('move by the product form', { categoryId: next.id }, [
        'product.category',
      ]),
      move('move one', [one.id]),
      move('move many', [one.id, two.id]),
      productForm('set stock on the product', { isOutOfStock: 'true' }, [
        'product.stock',
      ]),
      pair('set stock on its price', { isOutOfStock: true }, 'price.edit'),
      sent(
        'delete a product',
        { route: 'product', method: 'DELETE', query: { productId: one.id } },
        'product.delete',
      ),
      sent(
        'restore a product',
        {
          route: 'product/restore',
          method: 'POST',
          body: { productId: deleted.id },
        },
        'product.restore',
      ),
      // Prices.
      sent(
        'create a price',
        {
          route: 'prices',
          method: 'POST',
          body: { name: `${RUN} Newest`, price: '5', priceInTmt: '100' },
        },
        'price.create',
      ),
      pair('edit a price amount', { price: '12' }, 'price.edit'),
      pair('edit a price name', { name: `${RUN} Renamed` }, 'price.edit'),
      pair('put a sale on a price', { salePriceTmt: '150' }, 'price.edit'),
      pair('connect a price', { productId: two.id }, 'price.edit', free.id),
      pair('disconnect a price', { productId: null }, 'price.edit'),
      sent(
        'delete a price',
        { route: 'prices', method: 'DELETE', query: { id: owned.id } },
        'price.delete',
      ),
      sent(
        'upload a price sheet',
        {
          route: 'prices/bulk',
          method: 'POST',
          body: { dryRun: false, ...sheet },
        },
        'price.edit',
      ),
      // Product pictures.
      productForm('add a picture', {}, ['product.images'], ['imageUrl0']),
      productForm('add a link', { imageUrls: json([PASTED]) }, [
        'product.images',
      ]),
      productForm('remove a picture', { deleteImageUrls: json([first]) }, [
        'product.images',
      ]),
      productForm(
        'replace a picture',
        { deleteImageUrls: json([first]) },
        ['product.images'],
        ['imageUrl0'],
      ),
      productForm('reorder pictures', { imageOrder: json([second, first]) }, [
        'product.images',
      ]),
      // Categories.
      newCategory('create a category', {}, ['category.create']),
      newCategory('create a subcategory', { predecessorId: top.id }, [
        'category.create',
      ]),
      newCategory(
        'create a category with a picture',
        { popular: 'true' },
        ['category.create', 'category.images'],
        ['imageUrl'],
      ),
      categoryForm('rename', { name: json({ en: 'Other' }) }, [
        'category.rename',
      ]),
      categoryForm('move by the form', { predecessorId: next.id }, [
        'category.move',
      ]),
      hierarchy(
        'move by the tree',
        { action: 'setParent', categoryId: child.id, newPredecessorId: null },
        'category.move',
      ),
      hierarchy(
        'reorder',
        { action: 'reorderSibling', categoryId: next.id, direction: 'up' },
        'category.reorder',
      ),
      categoryForm('mark popular by the form', { popular: 'true' }, [
        'category.popular',
      ]),
      hierarchy(
        'mark popular by the tree',
        { action: 'setPopular', categoryId: top.id, popular: true },
        'category.popular',
      ),
      categoryForm('set a picture', {}, ['category.images'], ['imageUrl']),
      categoryForm('set a picture link', { imageUrl: PASTED }, [
        'category.images',
      ]),
      categoryForm('remove the picture', { imageUrl: '' }, ['category.images']),
      sent(
        'delete a category',
        { route: 'category', method: 'DELETE', query: { categoryId: top.id } },
        'category.delete',
      ),
      // Brands.
      sent(
        'create a brand',
        { route: 'brand', method: 'POST', body: { name: `${RUN} Other` } },
        'brand.create',
      ),
      sent(
        'rename a brand',
        {
          route: 'brand',
          method: 'PUT',
          body: { id: brand.id, name: `${RUN} Renamed` },
        },
        'brand.rename',
      ),
      // Turned away, and rightly: these have no approval.
      {
        what: 'delete a picture file',
        route: 'localImage',
        method: 'DELETE',
        query: { imgUrl: first },
        expected: needsApproval,
      },
      {
        what: 'bulk product edit (Superuser only)',
        route: 'product/bulk',
        method: 'POST',
        body: {},
        expected: { status: 403 },
      },
    ];
  }, 180_000);

  afterAll(async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.product.deleteMany({
      where: { slug: { startsWith: RUN.toLowerCase() } },
    });
    await prisma.prices.deleteMany({ where: { name: { startsWith: RUN } } });
    await prisma.category.deleteMany({
      where: { slug: { startsWith: RUN.toLowerCase() } },
    });
    await prisma.brand.deleteMany({ where: { name: { startsWith: RUN } } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.dollarRate.deleteMany({ where: { id: rateId ?? -1 } });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it.each(['a current', 'an expired'])(
    'changes nothing live with %s token',
    async (token) => {
      const session = token === 'a current' ? { headers: fresh } : expired;
      const before = await live();

      // eslint-disable-next-line no-restricted-syntax
      for (const { what, expected, ...request } of cases) {
        /* eslint-disable no-await-in-loop -- one at a time: each starts with
           nothing waiting and is compared on its own. */
        await prisma.suggestion.deleteMany({});
        const { status, body } = await send(request, session);
        const waiting = await prisma.suggestion.findMany({
          where: { status: 'WAITING' },
        });
        const actions = waiting.map((row) => row.action).sort();

        if (Array.isArray(expected)) {
          expect({ what, status, code: body.code, actions }).toEqual({
            what,
            status: 202,
            code: 'SENT_FOR_APPROVAL',
            actions: [...expected].sort(),
          });
        } else {
          expect({ what, status, code: body.code, actions }).toEqual({
            what,
            status: expected.status,
            code: expected.code,
            actions: [],
          });
        }
        expect({ what, ...(await live()) }).toEqual({ what, ...before });
        /* eslint-enable no-await-in-loop */
      }

      expect(revalidate).not.toHaveBeenCalled();
    },
    120_000,
  );
});
