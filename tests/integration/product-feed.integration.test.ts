import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks, RequestMethod } from 'node-mocks-http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;
type Query = Record<string, string | string[]>;

const feedApi = () => import('@/pages/api/product/feed.page');
const productApi = () => import('@/pages/api/product/index.page');

async function call(
  load: () => Promise<{ default: Handler }>,
  url: string,
  options: { method?: RequestMethod; query?: Query; token?: string } = {},
) {
  const handler = (await load()).default;
  const { req, res } = createMocks({
    method: options.method ?? 'GET',
    url,
    query: options.query ?? {},
    headers: options.token ? { authorization: `Bearer ${options.token}` } : {},
  });
  await handler(
    req as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return { status: res._getStatusCode(), json: res._getJSONData() };
}

interface FeedProduct {
  id: string;
  name: string;
  cachedPrice: number;
  categoryId: string;
}

/**
 * Issue #533: GET /api/product/feed, the endless "You might also like" feed.
 *
 * The integration DB is shared with other files, so every query here narrows
 * to this file's own brand: the feed then holds only products made below.
 *
 * Tree (sortOrder in brackets):
 *   A [0]                B [1]
 *   ├─ A1 [0]  (anchor)
 *   ├─ A2 [1]  (empty)
 *   ├─ A3 [2]
 *   └─ D  [3]  (deleted)
 */
describe('GET /api/product/feed (integration)', () => {
  let prisma: PrismaClient;
  const stamp = Date.now();
  const word = `qzfeed${stamp}`;
  const ids = {} as Record<
    'A' | 'A1' | 'A2' | 'A3' | 'D' | 'B' | 'brandX' | 'brandY',
    string
  >;
  // Product ids by label.
  const p: Record<string, string> = {};
  // Listable, in-stock brand X products per category, in creation order.
  const a1: string[] = [];
  const a3: string[] = [];
  const onA: string[] = [];
  const onB: string[] = [];
  const priceIds: string[] = [];

  const feed = async (query: Query, token?: string) =>
    call(feedApi, '/api/product/feed', { query, token });

  /** Every page of the feed until the cursor runs out. */
  async function walk(query: Query, token?: string) {
    const all: FeedProduct[] = [];
    let cursor: string | null = '';
    let pages = 0;
    while (cursor != null) {
      // eslint-disable-next-line no-await-in-loop
      const { status, json } = await feed(
        cursor ? { ...query, cursor } : query,
        token,
      );
      expect(status).toBe(200);
      expect(json.success).toBe(true);
      all.push(...json.data.products);
      cursor = json.data.nextCursor;
      pages += 1;
      expect(pages).toBeLessThan(20);
    }
    return { products: all, ids: all.map(({ id }) => id), pages };
  }

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();

    const category = (
      key: keyof typeof ids,
      sortOrder: number,
      predecessorId?: string,
    ) =>
      prisma.category
        .create({
          data: {
            name: `{"en":"Feed ${key}"}`,
            slug: `feed-${key.toLowerCase()}-${stamp}`,
            sortOrder,
            predecessorId,
          },
        })
        .then(({ id }) => {
          ids[key] = id;
        });
    await category('A', 0);
    await category('B', 1);
    await category('A1', 0, ids.A);
    await category('A2', 1, ids.A);
    await category('A3', 2, ids.A);
    await category('D', 3, ids.A);
    ids.brandX = (
      await prisma.brand.create({ data: { name: `Feed X ${stamp}` } })
    ).id;
    ids.brandY = (
      await prisma.brand.create({ data: { name: `Feed Y ${stamp}` } })
    ).id;

    const regular = await prisma.prices.create({
      data: { name: `feed-regular-${stamp}`, price: '1', priceInTmt: '100' },
    });
    const sale = await prisma.prices.create({
      data: {
        name: `feed-sale-${stamp}`,
        price: '1',
        priceInTmt: '200',
        salePriceTmt: '150',
      },
    });
    priceIds.push(regular.id, sale.id);

    let n = 0;
    const make = async (
      label: string,
      categoryId: string,
      data: Partial<{
        brandId: string;
        imgUrls: string[];
        cachedPrice: number;
        outOfStockAt: Date;
        deletedAt: Date;
        recommendedOrder: number;
        price: string;
        name: string;
      }> = {},
    ) => {
      n += 1;
      const product = await prisma.product.create({
        data: {
          slug: `feed-${label}-${stamp}`,
          name: data.name ?? `{"en":"Feed ${label}","ru":"Лента ${label}"}`,
          categoryId,
          brandId: data.brandId ?? ids.brandX,
          imgUrls: data.imgUrls ?? ['/media/feed.webp'],
          tags: [],
          videoUrls: [],
          price: data.price ?? `[${regular.id}]`,
          // Distinct prices, unrelated to creation order.
          cachedPrice: data.cachedPrice ?? 100 + ((n * 37) % 97),
          outOfStockAt: data.outOfStockAt,
          deletedAt: data.deletedAt,
          recommendedOrder: data.recommendedOrder,
          // Newest first is the default order: make it deterministic.
          createdAt: new Date(Date.UTC(2020, 0, 1) + n * 60_000),
        },
      });
      p[label] = product.id;
      return product.id;
    };

    for (let i = 1; i <= 25; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      a1.push(await make(`a1-${i}`, ids.A1));
    }
    await make('a1-oos', ids.A1, { outOfStockAt: new Date() });
    await make('a1-noimg', ids.A1, { imgUrls: [] });
    await make('a1-free', ids.A1, { cachedPrice: 0 });
    await make('a1-deleted', ids.A1, { deletedAt: new Date() });
    await make('a1-y', ids.A1, { brandId: ids.brandY });
    a3.push(
      await make('a3-1', ids.A3, {
        name: `{"en":"Feed ${word} one","ru":"Лента ${word}"}`,
      }),
    );
    a3.push(await make('a3-2', ids.A3));
    a3.push(await make('a3-3', ids.A3));
    onA.push(await make('a-1', ids.A));
    onA.push(await make('a-2', ids.A));
    onB.push(await make('b-pick', ids.B, { recommendedOrder: 0 }));
    onB.push(await make('b-sale', ids.B, { price: `[${sale.id}]` }));
    onB.push(await make('b-3', ids.B));
    onB.push(await make('b-4', ids.B));
    await make('d-1', ids.D);
    await prisma.category.update({
      where: { id: ids.D },
      data: { deletedAt: new Date() },
    });
  }, 180_000);

  afterAll(async () => {
    const categoryIds = [ids.A1, ids.A2, ids.A3, ids.D, ids.A, ids.B];
    await prisma?.product.deleteMany({
      where: { categoryId: { in: categoryIds } },
    });
    await prisma?.prices.deleteMany({ where: { id: { in: priceIds } } });
    // Children first: the parent relation cascades, but be explicit.
    await prisma?.category.deleteMany({
      where: { id: { in: [ids.A1, ids.A2, ids.A3, ids.D] } },
    });
    await prisma?.category.deleteMany({
      where: { id: { in: [ids.A, ids.B] } },
    });
    await prisma?.brand.deleteMany({
      where: { id: { in: [ids.brandX, ids.brandY] } },
    });
    await prisma?.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  /** Newest first, the default order within a segment. */
  const newestFirst = (list: string[]) => [...list].reverse();

  it('walks outward from the anchor without repeats: own category, siblings, parent, other roots', async () => {
    const { ids: got, pages } = await walk({
      anchorCategoryId: ids.A1,
      brandIds: ids.brandX,
    });
    expect(pages).toBe(2);
    expect(new Set(got).size).toBe(got.length);
    expect(got).toEqual([
      ...newestFirst(a1),
      ...newestFirst(a3),
      ...newestFirst(onA),
      ...newestFirst(onB),
    ]);
  });

  it('pages are 20 long until the last, and the last cursor is null', async () => {
    const first = await feed({
      anchorCategoryId: ids.A1,
      brandIds: ids.brandX,
    });
    expect(first.json.data.products).toHaveLength(20);
    expect(first.json.data.nextCursor).toEqual(expect.any(String));
    const second = await feed({
      anchorCategoryId: ids.A1,
      brandIds: ids.brandX,
      cursor: first.json.data.nextCursor,
    });
    expect(second.json.data.products).toHaveLength(14);
    expect(second.json.data.nextCursor).toBeNull();
  });

  it('never shows out-of-stock, imageless, priceless, deleted products or deleted categories to shoppers', async () => {
    const { ids: got } = await walk({ brandIds: ids.brandX });
    [
      p['a1-oos'],
      p['a1-noimg'],
      p['a1-free'],
      p['a1-deleted'],
      p['d-1'],
    ].forEach((id) => expect(got).not.toContain(id));
    expect([...got].sort()).toEqual([...a1, ...a3, ...onA, ...onB].sort());
  });

  it('a staff token also sees products without images, still in stock only', async () => {
    const staff = await createStaffPrincipal(prisma, UserRole.ADMIN);
    try {
      const { ids: got } = await walk(
        { anchorCategoryId: ids.A1, brandIds: ids.brandX },
        staff.accessToken,
      );
      expect(got).toContain(p['a1-noimg']);
      expect(got).not.toContain(p['a1-oos']);
      expect(got).not.toContain(p['a1-deleted']);
      const shopper = await walk(
        { anchorCategoryId: ids.A1, brandIds: ids.brandX },
        'not-a-jwt',
      );
      expect(shopper.ids).not.toContain(p['a1-noimg']);
    } finally {
      await prisma.user.deleteMany({ where: { id: staff.userId } });
    }
  });

  it('x.categoryIds leaves out the list it continues', async () => {
    const { ids: got } = await walk({
      anchorCategoryId: ids.A1,
      brandIds: ids.brandX,
      'x.categoryIds': ids.A1,
    });
    expect(got).toEqual([
      ...newestFirst(a3),
      ...newestFirst(onA),
      ...newestFirst(onB),
    ]);
  });

  it('x.categoryIds on a parent leaves out its whole subtree', async () => {
    const { ids: got } = await walk({
      anchorCategoryId: ids.A,
      brandIds: ids.brandX,
      'x.categoryIds': ids.A,
    });
    expect(got).toEqual(newestFirst(onB));
  });

  it('x.searchKeyword leaves out what the search matched', async () => {
    const { ids: got } = await walk({
      brandIds: ids.brandX,
      'x.searchKeyword': word,
    });
    expect(got).not.toContain(p['a3-1']);
    expect(got).toHaveLength(
      a1.length + a3.length + onA.length + onB.length - 1,
    );
  });

  it('x.categoryIds with x.searchKeyword leaves out only their intersection', async () => {
    const { ids: got } = await walk({
      anchorCategoryId: ids.A3,
      brandIds: ids.brandX,
      'x.categoryIds': ids.A3,
      'x.searchKeyword': word,
    });
    // The rest of A3 didn't match the search, so it is suggested first.
    expect(got.slice(0, 2)).toEqual(newestFirst([p['a3-2'], p['a3-3']]));
    expect(got).not.toContain(p['a3-1']);
  });

  it('x.sale leaves out the products on sale', async () => {
    const { ids: got } = await walk({ brandIds: ids.brandX, 'x.sale': '1' });
    expect(got).not.toContain(p['b-sale']);
    expect(got).toContain(p['b-pick']);
  });

  it('sale=1 keeps the feed to products on sale', async () => {
    const { ids: got } = await walk({ brandIds: ids.brandX, sale: '1' });
    expect(got).toEqual([p['b-sale']]);
  });

  it('x.recommended leaves out the admin picks', async () => {
    const { ids: got } = await walk({
      brandIds: ids.brandX,
      'x.recommended': '1',
    });
    expect(got).not.toContain(p['b-pick']);
    expect(got).toContain(p['b-sale']);
  });

  it('excludeIds leaves out cards shown elsewhere', async () => {
    const excluded = [a1[0], a1[1], onB[2]];
    const { ids: got } = await walk({
      anchorCategoryId: ids.A1,
      brandIds: ids.brandX,
      excludeIds: excluded,
    });
    excluded.forEach((id) => expect(got).not.toContain(id));
    expect(got).toHaveLength(
      a1.length + a3.length + onA.length + onB.length - 3,
    );
    const single = await walk({
      anchorCategoryId: ids.A1,
      brandIds: ids.brandX,
      excludeIds: a1[0],
    });
    expect(single.ids).not.toContain(a1[0]);
  });

  it('carries the brand filter over', async () => {
    const { ids: got } = await walk({
      anchorCategoryId: ids.A1,
      brandIds: ids.brandY,
    });
    expect(got).toEqual([p['a1-y']]);
  });

  it('carries the price range over', async () => {
    const { products } = await walk({
      brandIds: ids.brandX,
      minPrice: '120',
      maxPrice: '160',
    });
    expect(products.length).toBeGreaterThan(0);
    products.forEach(({ cachedPrice }) => {
      expect(cachedPrice).toBeGreaterThanOrEqual(120);
      expect(cachedPrice).toBeLessThanOrEqual(160);
    });
  });

  it('sorts within each segment by sortBy, keeping the segment order', async () => {
    const byPrice = async (sortBy: string) =>
      (await walk({ anchorCategoryId: ids.A1, brandIds: ids.brandX, sortBy }))
        .products;
    const asc = await byPrice('price_asc');
    const segmentOf = (id: string) =>
      // eslint-disable-next-line no-nested-ternary
      a1.includes(id) ? 0 : a3.includes(id) ? 1 : onA.includes(id) ? 2 : 3;
    const segments = asc.map(({ id }) => segmentOf(id));
    expect(segments).toEqual([...segments].sort((x, y) => x - y));
    const a1Prices = asc
      .filter(({ id }) => a1.includes(id))
      .map(({ cachedPrice }) => cachedPrice);
    expect(a1Prices).toHaveLength(25);
    expect(a1Prices).toEqual([...a1Prices].sort((x, y) => x - y));

    const desc = (await byPrice('price_desc'))
      .filter(({ id }) => a1.includes(id))
      .map(({ cachedPrice }) => cachedPrice);
    expect(desc).toEqual([...desc].sort((x, y) => y - x));
  });

  it('sortBy=discount falls back to the default order rather than failing', async () => {
    const { ids: got } = await walk({
      anchorCategoryId: ids.A1,
      brandIds: ids.brandX,
      sortBy: 'discount',
    });
    expect(got).toEqual([
      ...newestFirst(a1),
      ...newestFirst(a3),
      ...newestFirst(onA),
      ...newestFirst(onB),
    ]);
  });

  it('an anchor that is gone falls back to the whole catalog in root order', async () => {
    for (const anchor of [ids.D, '00000000-0000-4000-8000-000000000000']) {
      // eslint-disable-next-line no-await-in-loop
      const { ids: got } = await walk({
        anchorCategoryId: anchor,
        brandIds: ids.brandX,
      });
      const aTree = new Set([...a1, ...a3, ...onA]);
      const firstB = got.findIndex((id) => onB.includes(id));
      expect(got.slice(0, firstB).every((id) => aTree.has(id))).toBe(true);
      expect(got.slice(firstB)).toEqual(newestFirst(onB));
    }
  });

  it('x.categoryIds of a category that is gone excludes nothing', async () => {
    const { ids: got } = await walk({
      anchorCategoryId: ids.A1,
      brandIds: ids.brandX,
      'x.categoryIds': '00000000-0000-4000-8000-000000000000',
    });
    expect(got).toHaveLength(a1.length + a3.length + onA.length + onB.length);
  });

  it('narrows names to the locale when one is given', async () => {
    const ru = await feed({
      anchorCategoryId: ids.B,
      brandIds: ids.brandX,
      locale: 'ru',
    });
    const names = ru.json.data.products.map(({ name }: FeedProduct) => name);
    expect(names).toContain('Лента b-3');
    const raw = await feed({ anchorCategoryId: ids.B, brandIds: ids.brandX });
    expect(
      raw.json.data.products.map(({ name }: FeedProduct) => name),
    ).toContain('{"en":"Feed b-3","ru":"Лента b-3"}');
  });

  it('shows the display price on each card', async () => {
    const { products } = await walk({
      anchorCategoryId: ids.B,
      brandIds: ids.brandX,
    });
    const saleCard = products.find(({ id }) => id === p['b-sale']) as
      | (FeedProduct & { price: string; sale: unknown })
      | undefined;
    expect(saleCard?.price).toMatch(/\{150(\.0+)?\}$/);
    expect(saleCard?.sale).not.toBeNull();
  });

  it.each([['abc'], ['1.2.3'], ['-1.0'], ['99999.0']])(
    'rejects the cursor %j with 400',
    async (cursor) => {
      const { status, json } = await feed({ cursor });
      expect(status).toBe(400);
      expect(json.success).toBe(false);
    },
  );

  it('a cursor past the end returns an empty last page', async () => {
    const { status, json } = await feed({
      brandIds: ids.brandX,
      cursor: '9999.0',
    });
    expect(status).toBe(200);
    expect(json.data).toEqual({ products: [], nextCursor: null });
  });

  it('rejects more than 100 excludeIds, and ids with odd characters', async () => {
    const tooMany = Array.from({ length: 101 }, (_, i) => `id-${i}`);
    expect((await feed({ excludeIds: tooMany })).status).toBe(400);
    expect(
      (
        await feed({
          excludeIds: Array.from({ length: 100 }, (_, i) => `id-${i}`),
        })
      ).status,
    ).toBe(200);
    expect((await feed({ excludeIds: "x' OR 1=1" })).status).toBe(400);
    expect((await feed({ excludeIds: '' })).status).toBe(400);
  });

  it.each(['POST', 'PUT', 'DELETE'] as RequestMethod[])(
    'answers %s with 405',
    async (method) => {
      const { status } = await call(feedApi, '/api/product/feed', { method });
      expect(status).toBe(405);
    },
  );
});

describe('GET /api/product after the listing helpers moved out (integration)', () => {
  let prisma: PrismaClient;
  const stamp = Date.now();
  let categoryId: string;
  const made: string[] = [];

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    categoryId = (
      await prisma.category.create({
        data: { name: '{"en":"Feed regression"}', slug: `feed-reg-${stamp}` },
      })
    ).id;
    const price = await prisma.prices.create({
      data: { name: `feed-reg-${stamp}`, price: '1', priceInTmt: '42' },
    });
    const rows: [string, number, Date | null][] = [
      ['cheap', 10, null],
      ['dear', 30, null],
      ['mid', 20, null],
      ['gone', 5, new Date()],
    ];
    for (const [label, cachedPrice, outOfStockAt] of rows) {
      // eslint-disable-next-line no-await-in-loop
      const product = await prisma.product.create({
        data: {
          slug: `feed-reg-${label}-${stamp}`,
          name: `{"en":"Reg ${label}","ru":"Рег ${label}"}`,
          categoryId,
          imgUrls: ['/media/reg.webp'],
          tags: [],
          videoUrls: [],
          price: `[${price.id}]`,
          cachedPrice,
          outOfStockAt,
        },
      });
      made.push(product.id);
    }
  }, 180_000);

  afterAll(async () => {
    await prisma?.product.deleteMany({ where: { categoryId } });
    await prisma?.category.deleteMany({ where: { id: categoryId } });
    await prisma?.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  const list = async (query: Query) =>
    (
      await call(productApi, '/api/product', {
        query: { categoryId, ...query },
      })
    ).json.data as { name: string; price: string; sale: unknown }[];

  it('still sorts with out-of-stock last, prices and locale applied', async () => {
    const asc = await list({ sortBy: 'price_asc', locale: 'en' });
    expect(asc.map(({ name }) => name)).toEqual([
      'Reg cheap',
      'Reg mid',
      'Reg dear',
      'Reg gone',
    ]);
    asc.forEach(({ price }) => expect(price).toMatch(/\{42\}$/));
    asc.forEach((product) => expect(product).toHaveProperty('sale'));

    const desc = await list({ sortBy: 'price_desc', locale: 'en' });
    expect(desc.map(({ name }) => name)).toEqual([
      'Reg dear',
      'Reg mid',
      'Reg cheap',
      'Reg gone',
    ]);

    const raw = await list({ sortBy: 'a_z' });
    expect(raw[0].name).toBe('{"en":"Reg cheap","ru":"Рег cheap"}');
  });
});
