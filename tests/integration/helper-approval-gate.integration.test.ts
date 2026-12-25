import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks, RequestMethod } from 'node-mocks-http';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal, StaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;

const ROUTES = {
  product: () => import('@/pages/api/product/index.page'),
  prices: () => import('@/pages/api/prices/index.page'),
  category: () => import('@/pages/api/category.page'),
  hierarchy: () => import('@/pages/api/category/hierarchy.page'),
  brand: () => import('@/pages/api/brand/index.page'),
};
type Route = keyof typeof ROUTES;

const BOUNDARY = 'approvalgate';
const RATE = 20;

/** A form as the admin screens post it; `file` adds an upload. */
function multipart(fields: Record<string, string>, file?: string): string {
  const parts = Object.entries(fields).map(
    ([name, value]) =>
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}`,
  );
  if (file != null) {
    parts.push(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${file}"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\nnot really a picture`,
    );
  }
  parts.push(`--${BOUNDARY}--`);
  return parts.join('\r\n');
}

describe('Helper changes wait for approval (integration)', () => {
  let prisma: PrismaClient;
  let helper: StaffPrincipal;
  let other: StaffPrincipal;
  let admin: StaffPrincipal;
  let mediaDir: string;
  const ids = {
    brand: '',
    brand2: '',
    top: '',
    top2: '',
    child: '',
    product: '',
    price: '',
    price2: '',
    rate: 0,
  };

  const call = async (
    route: Route,
    method: RequestMethod,
    {
      who = helper,
      query = {},
      body,
      form,
      file,
    }: {
      who?: StaffPrincipal;
      query?: Record<string, string>;
      body?: object;
      form?: Record<string, string>;
      file?: string;
    } = {},
  ) => {
    const handler = (await ROUTES[route]()).default as Handler;
    const { req: mock, res } = createMocks({
      method,
      url: `/api/${route}`,
      query,
      body: body as Record<string, unknown>,
      cookies: {},
      headers: {
        authorization: `Bearer ${who.accessToken}`,
        ...(form
          ? { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` }
          : {}),
      },
    });
    const req = form
      ? Object.assign(Readable.from(Buffer.from(multipart(form, file))), {
          url: mock.url,
          method,
          headers: mock.headers,
          query: mock.query,
          cookies: {},
        })
      : mock;
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    const raw = res._getData() as string;
    return {
      status: res._getStatusCode(),
      body: raw ? JSON.parse(raw) : {},
    };
  };

  /** Every row of every table but the suggestions themselves. */
  const live = async () => {
    const tables = await prisma.$queryRaw<{ name: string }[]>`
      SELECT tablename::text AS name FROM pg_tables
      WHERE schemaname = 'public' AND tablename NOT LIKE 'Suggestion%'
      ORDER BY 1`;
    const rows: Record<string, unknown> = {};
    for (const { name } of tables) {
      rows[name] = await prisma.$queryRawUnsafe(
        `SELECT t::text AS row FROM "${name}" t ORDER BY 1`,
      );
    }
    return rows;
  };

  const waiting = () =>
    prisma.suggestion.findMany({
      where: { status: 'WAITING' },
      orderBy: [{ createdAt: 'asc' }, { field: 'asc' }],
    });

  const productForm = async (changes: Record<string, string> = {}) => {
    const product = await prisma.product.findUniqueOrThrow({
      where: { id: ids.product },
    });
    return {
      name: product.name,
      categoryId: product.categoryId!,
      brandId: product.brandId!,
      description: product.description ?? '',
      price: `[${ids.price}]{200}`,
      tags: JSON.stringify(product.tags),
      videoUrls: JSON.stringify(['', '', '']),
      isOutOfStock: 'false',
      ...changes,
    };
  };

  const editProductForm = async (
    changes?: Record<string, string>,
    file?: string,
  ) =>
    call('product', 'PUT', {
      query: { productId: ids.product },
      form: await productForm(changes),
      file,
    });

  const pricePut = (pricePairs: object[], who = helper) =>
    call('prices', 'PUT', { who, body: { pricePairs } });

  /** The pair the update-prices screen sends for a typed dollar price. */
  const dollars = (id: string, usd: number) => ({
    id,
    price: String(usd),
    priceInTmt: String(usd * RATE),
    displayPriceTmt: String(usd * RATE),
  });

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'approval-gate-'));
    vi.stubEnv('PRODUCT_IMAGES_DIR', mediaDir);
    vi.stubEnv('CATEGORY_IMAGES_DIR', mediaDir);
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();

    helper = await createStaffPrincipal(prisma, UserRole.HELPER);
    other = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);

    const brand = async (name: string) =>
      (await prisma.brand.create({ data: { name } })).id;
    ids.brand = await brand('GateBrand');
    ids.brand2 = await brand('GateBrand Two');
    const category = async (
      en: string,
      sortOrder: number,
      predecessorId?: string,
    ) =>
      (
        await prisma.category.create({
          data: {
            name: JSON.stringify({ en, ru: `${en} ru` }),
            slug: `${en.toLowerCase().replace(/ /g, '-')}-${Date.now()}`,
            sortOrder,
            predecessorId,
          },
        })
      ).id;
    ids.top = await category('Gate Top', 900);
    ids.top2 = await category('Gate Second', 901);
    ids.child = await category('Gate Child', 0, ids.top);
    ids.rate = (
      await prisma.dollarRate.create({ data: { name: 'Gate', rate: RATE } })
    ).id;
    const price = async (name: string) =>
      (
        await prisma.prices.create({
          data: {
            name,
            price: '10',
            priceInTmt: '200',
            displayPriceTmt: '200',
            dollarRateId: ids.rate,
          },
        })
      ).id;
    ids.price = await price('Gate Price');
    ids.price2 = await price('Gate Price Two');
    ids.product = (
      await prisma.product.create({
        data: {
          name: JSON.stringify({ en: 'Gate Phone', ru: 'Телефон' }),
          slug: `gate-phone-${Date.now()}`,
          categoryId: ids.child,
          brandId: ids.brand,
          description: JSON.stringify({ en: 'Line one\r\nLine two' }),
          imgUrls: ['https://example.test/a.jpg'],
          price: `[${ids.price}]`,
          cachedPrice: 200,
        },
      })
    ).id;
    await prisma.prices.update({
      where: { id: ids.price },
      data: { productId: ids.product },
    });
  }, 180_000);

  beforeEach(async () => {
    await prisma.suggestion.deleteMany({});
  });

  afterAll(async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.product.deleteMany({ where: { id: ids.product } });
    await prisma.category.deleteMany({ where: { id: ids.child } });
    await prisma.category.deleteMany({
      where: { id: { in: [ids.top, ids.top2] } },
    });
    await prisma.prices.deleteMany({
      where: { id: { in: [ids.price, ids.price2] } },
    });
    await prisma.dollarRate.deleteMany({ where: { id: ids.rate } });
    await prisma.brand.deleteMany({
      where: { id: { in: [ids.brand, ids.brand2] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [helper.userId, other.userId, admin.userId] } },
    });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
    fs.rmSync(mediaDir, { recursive: true, force: true });
  });

  it('keeps the shop as it is after a price change and stores the suggestion', async () => {
    const before = await live();

    const { status, body } = await pricePut([dollars(ids.price, 12)]);

    expect(status).toBe(202);
    const [row, ...rest] = await waiting();
    expect(rest).toEqual([]);
    expect(body).toEqual({
      success: false,
      code: 'SENT_FOR_APPROVAL',
      message: 'Sent for approval',
      data: { suggestionIds: [row.id], replaced: [] },
    });
    // Only the typed figure: manat is worked out at approval.
    expect(row).toMatchObject({
      action: 'price.edit',
      itemId: ids.price,
      field: 'amount',
      oldValue: { price: '10' },
      newValue: { price: '12' },
      authorId: helper.userId,
    });
    expect(await live()).toEqual(before);
  });

  it('changes nothing live for any action a Helper may send', async () => {
    const before = await live();
    const sent: [string, Awaited<ReturnType<typeof call>>][] = [];
    const send = async (
      what: string,
      request: () => ReturnType<typeof call>,
    ) => {
      sent.push([what, await request()]);
      await prisma.suggestion.updateMany({
        data: { status: 'WITHDRAWN' },
        where: { status: 'WAITING' },
      });
      await prisma.suggestionLock.deleteMany({});
    };

    await send('product form', () =>
      editProductForm({
        name: JSON.stringify({ en: 'Gate Phone Pro', ru: 'Телефон' }),
        description: JSON.stringify({ en: 'Line one\nLine 2' }),
        categoryId: ids.top2,
        brandId: ids.brand2,
        price: '',
        tags: JSON.stringify(['128gb']),
        videoUrls: JSON.stringify(['https://example.test/v', '']),
        isOutOfStock: 'true',
      }),
    );
    await send('products page row', () =>
      call('product', 'PUT', {
        query: { productId: ids.product },
        form: { categoryId: ids.top2, isOutOfStock: 'true' },
      }),
    );
    await send('update prices', () =>
      pricePut([
        {
          ...dollars(ids.price, 30),
          name: 'Gate Price New',
          salePriceTmt: '150',
          isOutOfStock: true,
        },
        { id: ids.price2, productId: ids.product },
      ]),
    );
    await send('price delete', () =>
      call('prices', 'DELETE', { query: { id: ids.price2 } }),
    );
    await send('category form', () =>
      call('category', 'PUT', {
        query: { categoryId: ids.child },
        form: {
          name: JSON.stringify({ en: 'Gate Kid', ru: 'Gate Child ru' }),
          predecessorId: '',
          popular: 'true',
        },
      }),
    );
    await send('move', () =>
      call('hierarchy', 'POST', {
        body: {
          action: 'setParent',
          categoryId: ids.child,
          newPredecessorId: ids.top2,
        },
      }),
    );
    await send('popular', () =>
      call('hierarchy', 'POST', {
        body: { action: 'setPopular', categoryId: ids.top, popular: true },
      }),
    );
    await send('reorder', () =>
      call('hierarchy', 'POST', {
        body: {
          action: 'reorderSibling',
          categoryId: ids.top,
          direction: 'down',
        },
      }),
    );
    await send('brand rename', () =>
      call('brand', 'PUT', { body: { id: ids.brand, name: 'GateBrand New' } }),
    );

    for (const [what, { status, body }] of sent) {
      expect([what, status, body.code]).toEqual([
        what,
        202,
        'SENT_FOR_APPROVAL',
      ]);
    }
    expect(await live()).toEqual(before);

    const groups = sent.map(async ([what, { body }]) => {
      const rows = await prisma.suggestion.findMany({
        where: { id: { in: body.data.suggestionIds } },
      });
      expect(new Set(rows.map((row) => row.groupId)).size).toBe(1);
      return [what, rows.map((row) => `${row.action} ${row.field}`).sort()];
    });
    expect(Object.fromEntries(await Promise.all(groups))).toEqual({
      'product form': [
        'product.category categoryId',
        'product.description description.en',
        'product.edit brandId',
        'product.edit name.en',
        'product.edit price',
        'product.edit tags',
        'product.edit videoUrls',
        'product.stock stock',
      ],
      'products page row': [
        'product.category categoryId',
        'product.stock stock',
      ],
      'update prices': [
        'price.edit amount',
        'price.edit isOutOfStock',
        'price.edit name',
        'price.edit productId',
        'price.edit salePriceTmt',
      ],
      'price delete': ['price.delete delete'],
      'category form': [
        'category.move parentId',
        'category.popular popular',
        'category.rename name.en',
      ],
      move: ['category.move parentId'],
      popular: ['category.popular popular'],
      reorder: ['category.reorder order'],
      'brand rename': ['brand.rename name'],
    });
    expect(fs.readdirSync(mediaDir)).toEqual([]);
  });

  it('refuses the whole request when any part of it is not covered', async () => {
    const before = await live();
    const rename = { en: 'Gate Phone Pro' };
    const changed = { name: JSON.stringify(rename) };
    const requests: [string, () => ReturnType<typeof call>][] = [
      ['upload', () => editProductForm(changed, 'imageUrl0')],
      [
        'image removed',
        () =>
          editProductForm({
            ...changed,
            deleteImageUrls: JSON.stringify(['https://example.test/a.jpg']),
          }),
      ],
      [
        'image pasted',
        () =>
          editProductForm({
            ...changed,
            imageUrls: JSON.stringify(['https://example.test/b.jpg']),
          }),
      ],
      [
        'recommended',
        () => editProductForm({ ...changed, isRecommended: 'true' }),
      ],
      ['unknown field', () => editProductForm({ ...changed, slug: 'x' })],
      [
        'rate',
        () =>
          pricePut([
            dollars(ids.price, 12),
            { id: ids.price2, dollarRateId: null },
          ]),
      ],
      [
        'price category',
        () => pricePut([{ ...dollars(ids.price, 12), categoryId: ids.top }]),
      ],
      ['checked mark', () => pricePut([{ id: ids.price, markChecked: true }])],
      [
        'category image',
        () =>
          call('category', 'PUT', {
            query: { categoryId: ids.top },
            form: {
              name: JSON.stringify({ en: 'Renamed' }),
              imageUrl: 'https://example.test/c.jpg',
            },
          }),
      ],
      ['price create', () => call('prices', 'POST', { body: { name: 'x' } })],
      [
        'product delete',
        () => call('product', 'DELETE', { query: { productId: ids.product } }),
      ],
      [
        'category delete',
        () => call('category', 'DELETE', { query: { categoryId: ids.top2 } }),
      ],
      [
        'category with a picture',
        () =>
          call('category', 'POST', {
            form: { name: JSON.stringify({ en: 'Pictured' }) },
            file: 'imageUrl',
          }),
      ],
      [
        'brand delete',
        () => call('brand', 'DELETE', { query: { id: ids.brand2 } }),
      ],
      [
        'brand order',
        () => call('brand', 'PATCH', { body: { order: [ids.brand] } }),
      ],
    ];

    for (const [what, request] of requests) {
      const { status, body } = await request();
      expect([what, status, body.code]).toEqual([
        what,
        403,
        'HELPER_NEEDS_APPROVAL',
      ]);
    }
    expect(await waiting()).toEqual([]);
    expect(await live()).toEqual(before);
    expect(fs.readdirSync(mediaDir)).toEqual([]);
  });

  it('stores all of a multi-price save or none, naming who holds a field', async () => {
    await pricePut([dollars(ids.price2, 11)], other);

    const { status, body } = await pricePut([
      dollars(ids.price, 12),
      dollars(ids.price2, 13),
    ]);

    expect(status).toBe(409);
    expect(body).toMatchObject({
      success: false,
      code: 'SUGGESTION_HELD',
      data: { holderName: 'Staff HELPER' },
    });
    expect((await waiting()).map((row) => row.authorId)).toEqual([
      other.userId,
    ]);
  });

  it('checks a sale against the new price sent with it', async () => {
    // 210 manat is above the live price (200) and below the new one (240).
    const sale = { ...dollars(ids.price2, 12), salePriceTmt: '210' };
    const tooHigh = await pricePut([{ ...sale, salePriceTmt: '240' }]);
    expect([tooHigh.status, tooHigh.body.message]).toEqual([
      400,
      'salePriceInvalid',
    ]);
    const { status, body } = await pricePut([sale]);
    expect(status).toBe(202);
    const { approveSuggestions } = await import('@/lib/suggestions/engine');

    // Sale listed first: bulk approval still applies the amount before it.
    const results = await approveSuggestions(
      [...body.data.suggestionIds].reverse(),
      { id: admin.userId, name: 'Admin' },
      { revalidator: { revalidate: async () => undefined } },
    );

    expect(
      results !== 'TOO_MANY_AT_ONCE' && results.map((r) => r.outcome.ok),
    ).toEqual([true, true]);
    expect(
      await prisma.prices.findUniqueOrThrow({ where: { id: ids.price2 } }),
    ).toMatchObject({ price: '12', salePriceTmt: '210' });
    await prisma.prices.update({
      where: { id: ids.price2 },
      data: {
        price: '10',
        priceInTmt: '200',
        displayPriceTmt: '200',
        salePriceTmt: null,
      },
    });
  });

  it('replaces the same Helper’s waiting change and says which', async () => {
    const first = await pricePut([dollars(ids.price, 12)]);
    const second = await pricePut([dollars(ids.price, 13)]);

    expect(second.body.data.replaced).toEqual(first.body.data.suggestionIds);
    expect(await waiting()).toHaveLength(1);
  });

  it('suggests nothing for a form saved as it is', async () => {
    const product = await editProductForm();
    const price = await pricePut([
      { id: ids.price, price: '10.00', markChecked: false },
    ]);

    for (const { status, body } of [product, price]) {
      expect([status, body.success, body.code]).toEqual([
        400,
        false,
        'SUGGESTION_NOTHING_CHANGED',
      ]);
    }
    expect(await waiting()).toEqual([]);
  });

  it('answers a refused value as the direct change would', async () => {
    const { status, body } = await call('brand', 'PUT', {
      body: { id: ids.brand, name: 'GateBrand Two' },
    });
    expect([status, body.code, body.message]).toEqual([
      400,
      'SUGGESTION_INVALID',
      'Brand already exists',
    ]);
    const gone = await call('prices', 'DELETE', { query: { id: 'no-such' } });
    expect([gone.status, gone.body.success]).toEqual([404, false]);
    expect(await waiting()).toEqual([]);
  });

  it('takes a reorder back when the steps lead to the live order', async () => {
    const step = (direction: 'up' | 'down') =>
      call('hierarchy', 'POST', {
        body: { action: 'reorderSibling', categoryId: ids.top, direction },
      });
    const down = await step('down');
    const up = await step('up');

    expect(up.body).toMatchObject({
      code: 'SUGGESTION_NOTHING_CHANGED',
      data: { replaced: down.body.data.suggestionIds },
    });
    expect(await waiting()).toEqual([]);
  });

  it('approves a move to the top and the popular mark sent with it', async () => {
    const { body } = await call('category', 'PUT', {
      query: { categoryId: ids.child },
      form: { predecessorId: '', popular: 'true' },
    });
    const { approveSuggestions } = await import('@/lib/suggestions/engine');

    const results = await approveSuggestions(
      body.data.suggestionIds,
      { id: admin.userId, name: 'Admin' },
      { revalidator: { revalidate: async () => undefined } },
    );

    expect(
      results !== 'TOO_MANY_AT_ONCE' && results.map((r) => r.outcome.ok),
    ).toEqual([true, true]);
    expect(
      await prisma.category.findUniqueOrThrow({ where: { id: ids.child } }),
    ).toMatchObject({ predecessorId: null, popular: true });
    await prisma.category.update({
      where: { id: ids.child },
      data: { predecessorId: ids.top, popular: false },
    });
  });

  it('leaves an Admin’s changes direct', async () => {
    const { status, body } = await pricePut([dollars(ids.price, 14)], admin);

    expect([status, body.success]).toEqual([200, true]);
    expect(
      await prisma.prices.findUniqueOrThrow({ where: { id: ids.price } }),
    ).toMatchObject({ price: '14' });
    expect(await waiting()).toEqual([]);
  });
});
