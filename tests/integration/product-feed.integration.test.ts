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
 * The feed ignores filters, and the integration DB is shared with other
 * files, so every walk covers the whole catalog: assertions look only at this
 * file's own products (`mine`), whose relative order is still the feed's.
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
    'A' | 'A1' | 'A2' | 'A3' | 'D' | 'B' | 'brandX' | 'brandY' | 'purple',
    string
  >;
  // Product ids by label.
  const p: Record<string, string> = {};
  // Listable, in-stock brand X products per category, in creation order.
  const a1: string[] = [];
  const a3: string[] = [];
  const onA: string[] = [];
  const onB: string[] = [];
  // The one brand Y product, the newest in A1.
  let a1y = '';
  const priceIds: string[] = [];
  // Every product this file made, listable or not.
  const own = new Set<string>();
  const mine = (list: string[]) => list.filter((id) => own.has(id));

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
      // The whole shared catalog, a page of 20 at a time.
      expect(pages).toBeLessThan(200);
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
    // Hex in the purple family; the storefront filters by family name.
    ids.purple = (
      await prisma.color.create({
        data: { name: `Feed Violet ${stamp}`, hex: '#7b4fb5' },
      })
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
      own.add(product.id);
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
    a1y = await make('a1-y', ids.A1, { brandId: ids.brandY });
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
    // Two A1 products and one in A3 come in purple.
    await Promise.all(
      [a1[0], a1[1], p['a3-2']].map((id) =>
        prisma.product.update({
          where: { id },
          data: { colors: { connect: [{ id: ids.purple }] } },
        }),
      ),
    );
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
    await prisma?.color.deleteMany({ where: { id: ids.purple } });
    await prisma?.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  /** Newest first, the default order within a segment. */
  const newestFirst = (list: string[]) => [...list].reverse();
  /** A1 in the default order: the brand Y product is its newest. */
  const a1Order = () => newestFirst([...a1, a1y]);
  /** Every listable product of this file, in the feed's order from A1. */
  const fromA1 = () => [
    ...a1Order(),
    ...newestFirst(a3),
    ...newestFirst(onA),
    ...newestFirst(onB),
  ];
  const listable = () => [...a1, a1y, ...a3, ...onA, ...onB];

  it('walks outward from the anchor without repeats: own category, siblings, parent, other roots', async () => {
    const { ids: got } = await walk({ anchorCategoryId: ids.A1 });
    expect(new Set(got).size).toBe(got.length);
    expect(mine(got)).toEqual(fromA1());
  });

  it('pages are 20 long until the last, the first one all from the anchor', async () => {
    const first = await feed({ anchorCategoryId: ids.A1 });
    expect(first.json.data.products).toHaveLength(20);
    expect(first.json.data.products.map(({ id }: FeedProduct) => id)).toEqual(
      a1Order().slice(0, 20),
    );
    expect(first.json.data.nextCursor).toEqual(expect.any(String));
    const { pages, products } = await walk({ anchorCategoryId: ids.A1 });
    // walk() stops on a null cursor; every page but the last is full.
    expect(products.length).toBeGreaterThan((pages - 1) * 20 - 1);
    expect(products.length).toBeLessThanOrEqual(pages * 20);
  });

  it('never shows out-of-stock, imageless, priceless, deleted products or deleted categories to shoppers', async () => {
    const { ids: got } = await walk({});
    [
      p['a1-oos'],
      p['a1-noimg'],
      p['a1-free'],
      p['a1-deleted'],
      p['d-1'],
    ].forEach((id) => expect(got).not.toContain(id));
    expect([...mine(got)].sort()).toEqual(listable().sort());
  });

  it('a staff token also sees products without images, still in stock only', async () => {
    const staff = await createStaffPrincipal(prisma, UserRole.ADMIN);
    try {
      const { ids: got } = await walk(
        { anchorCategoryId: ids.A1 },
        staff.accessToken,
      );
      expect(got).toContain(p['a1-noimg']);
      expect(got).not.toContain(p['a1-oos']);
      expect(got).not.toContain(p['a1-deleted']);
      const shopper = await walk({ anchorCategoryId: ids.A1 }, 'not-a-jwt');
      expect(shopper.ids).not.toContain(p['a1-noimg']);
    } finally {
      await prisma.user.deleteMany({ where: { id: staff.userId } });
    }
  });

  it('x.categoryIds leaves out the list it continues', async () => {
    const { ids: got } = await walk({
      anchorCategoryId: ids.A1,
      'x.categoryIds': ids.A1,
    });
    expect(mine(got)).toEqual([
      ...newestFirst(a3),
      ...newestFirst(onA),
      ...newestFirst(onB),
    ]);
  });

  it('x.categoryIds on a parent leaves out its whole subtree', async () => {
    const { ids: got } = await walk({
      anchorCategoryId: ids.A,
      'x.categoryIds': ids.A,
    });
    expect(mine(got)).toEqual(newestFirst(onB));
  });

  it('x.searchKeyword leaves out what the search matched', async () => {
    const { ids: got } = await walk({ 'x.searchKeyword': word });
    expect(got).not.toContain(p['a3-1']);
    expect(mine(got)).toHaveLength(listable().length - 1);
  });

  it('x.categoryIds with x.searchKeyword leaves out only their intersection', async () => {
    const { ids: got } = await walk({
      anchorCategoryId: ids.A3,
      'x.categoryIds': ids.A3,
      'x.searchKeyword': word,
    });
    // The rest of A3 didn't match the search, so it is suggested first.
    expect(got.slice(0, 2)).toEqual(newestFirst([p['a3-2'], p['a3-3']]));
    expect(got).not.toContain(p['a3-1']);
  });

  it('x.sale leaves out the products on sale', async () => {
    const { ids: got } = await walk({ 'x.sale': '1' });
    expect(got).not.toContain(p['b-sale']);
    expect(got).toContain(p['b-pick']);
  });

  it('x.recommended leaves out the admin picks', async () => {
    const { ids: got } = await walk({ 'x.recommended': '1' });
    expect(got).not.toContain(p['b-pick']);
    expect(got).toContain(p['b-sale']);
  });

  it('excludeIds leaves out cards shown elsewhere', async () => {
    const excluded = [a1[0], a1[1], onB[2]];
    const { ids: got } = await walk({
      anchorCategoryId: ids.A1,
      excludeIds: excluded,
    });
    expect(mine(got)).toEqual(fromA1().filter((id) => !excluded.includes(id)));
    const single = await walk({
      anchorCategoryId: ids.A1,
      excludeIds: a1[0],
    });
    expect(single.ids).not.toContain(a1[0]);
  });

  describe('filters belong to the list, not the feed', () => {
    it('x.brandIds with x.categoryIds leaves out only that brand in that category', async () => {
      const { ids: got } = await walk({
        anchorCategoryId: ids.A1,
        'x.categoryIds': ids.A1,
        'x.brandIds': ids.brandY,
      });
      // The rest of A1 (brand X) is the nearest suggestion.
      expect(mine(got)).toEqual(fromA1().filter((id) => id !== a1y));
    });

    it('x.brandIds alone leaves out that brand everywhere and shows the others', async () => {
      const { ids: got } = await walk({ 'x.brandIds': ids.brandX });
      expect(mine(got)).toEqual([a1y]);
    });

    it('x.colors leaves out only the listed colour inside the listed category', async () => {
      const { ids: got } = await walk({
        anchorCategoryId: ids.A1,
        'x.categoryIds': ids.A1,
        'x.colors': 'purple',
      });
      expect(got).not.toContain(a1[0]);
      expect(got).not.toContain(a1[1]);
      // Purple too, but outside the list's category: still suggested.
      expect(got).toContain(p['a3-2']);
      expect(mine(got)).toHaveLength(listable().length - 2);
    });

    it('x.minPrice / x.maxPrice leave out only the list’s price range in its category', async () => {
      const rows = await prisma.product.findMany({
        where: { id: { in: listable() } },
        select: { id: true, cachedPrice: true, categoryId: true },
      });
      const inList = new Set(
        rows
          .filter(
            ({ categoryId, cachedPrice }) =>
              categoryId === ids.A1 &&
              (cachedPrice ?? 0) >= 120 &&
              (cachedPrice ?? 0) <= 160,
          )
          .map(({ id }) => id),
      );
      expect(inList.size).toBeGreaterThan(0);
      const { ids: got } = await walk({
        anchorCategoryId: ids.A1,
        'x.categoryIds': ids.A1,
        'x.minPrice': '120',
        'x.maxPrice': '160',
      });
      expect(mine(got)).toEqual(fromA1().filter((id) => !inList.has(id)));
    });

    it('x.minPrice alone leaves out only the list’s open-ended range', async () => {
      const rows = await prisma.product.findMany({
        where: { id: { in: listable() } },
        select: { id: true, cachedPrice: true, categoryId: true },
      });
      const inList = new Set(
        rows
          .filter(
            ({ categoryId, cachedPrice }) =>
              categoryId === ids.A1 && (cachedPrice ?? 0) >= 150,
          )
          .map(({ id }) => id),
      );
      expect(inList.size).toBeGreaterThan(0);
      const { ids: got } = await walk({
        anchorCategoryId: ids.A1,
        'x.categoryIds': ids.A1,
        'x.minPrice': '150',
      });
      expect(mine(got)).toEqual(fromA1().filter((id) => !inList.has(id)));
    });

    it('x.sale with x.categoryIds leaves out only that category’s sale', async () => {
      // The list: B's products on sale (the rail's sale toggle inside B).
      const inB = await walk({
        anchorCategoryId: ids.B,
        'x.categoryIds': ids.B,
        'x.sale': '1',
      });
      expect(inB.ids).not.toContain(p['b-sale']);
      expect(mine(inB.ids)).toHaveLength(listable().length - 1);
      // A1 has nothing on sale, so its list left nothing to leave out, and
      // B's sale product, outside that list, is still suggested.
      const inA1 = await walk({
        anchorCategoryId: ids.A1,
        'x.categoryIds': ids.A1,
        'x.sale': '1',
      });
      expect(mine(inA1.ids)).toEqual(fromA1());
    });

    it('a filtered list’s feed covers every other product once, nearest first', async () => {
      // The list: brand X in A1. The feed: everything else, each once.
      const { ids: got } = await walk({
        anchorCategoryId: ids.A1,
        'x.categoryIds': ids.A1,
        'x.brandIds': ids.brandX,
      });
      expect(new Set(got).size).toBe(got.length);
      expect(mine(got)).toEqual([
        a1y,
        ...newestFirst(a3),
        ...newestFirst(onA),
        ...newestFirst(onB),
      ]);
    });

    it('ignores the old narrowing params', async () => {
      const { ids: got } = await walk({
        anchorCategoryId: ids.A1,
        brandIds: ids.brandY,
        colors: 'purple',
        minPrice: '120',
        maxPrice: '121',
        sale: '1',
        inStock: '1',
      });
      expect(mine(got)).toEqual(fromA1());
    });

    it.each(['price_asc', 'price_desc', 'a_z', 'newest', 'discount'])(
      'ignores sortBy=%s: always the default order',
      async (sortBy) => {
        const { ids: got } = await walk({ anchorCategoryId: ids.A1, sortBy });
        expect(mine(got)).toEqual(fromA1());
      },
    );
  });

  it('an anchor that is gone falls back to the whole catalog in root order', async () => {
    for (const anchor of [ids.D, '00000000-0000-4000-8000-000000000000']) {
      // eslint-disable-next-line no-await-in-loop
      const { ids: got } = await walk({ anchorCategoryId: anchor });
      const ownOrder = mine(got);
      const aTree = new Set([...a1, a1y, ...a3, ...onA]);
      const firstB = ownOrder.findIndex((id) => onB.includes(id));
      expect(ownOrder.slice(0, firstB).every((id) => aTree.has(id))).toBe(true);
      expect(ownOrder.slice(firstB)).toEqual(newestFirst(onB));
    }
  });

  it('x.categoryIds of a category that is gone excludes nothing', async () => {
    const { ids: got } = await walk({
      anchorCategoryId: ids.A1,
      'x.categoryIds': '00000000-0000-4000-8000-000000000000',
    });
    expect(mine(got)).toEqual(fromA1());
  });

  it('narrows names to the locale when one is given', async () => {
    const ru = await feed({ anchorCategoryId: ids.B, locale: 'ru' });
    const names = ru.json.data.products.map(({ name }: FeedProduct) => name);
    expect(names).toContain('Лента b-3');
    const raw = await feed({ anchorCategoryId: ids.B });
    expect(
      raw.json.data.products.map(({ name }: FeedProduct) => name),
    ).toContain('{"en":"Feed b-3","ru":"Лента b-3"}');
  });

  it('shows the display price on each card', async () => {
    // B is the anchor, so its products open the first page.
    const { json } = await feed({ anchorCategoryId: ids.B });
    const saleCard = json.data.products.find(
      ({ id }: FeedProduct) => id === p['b-sale'],
    ) as (FeedProduct & { price: string; sale: unknown }) | undefined;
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
    const { status, json } = await feed({ cursor: '9999.0' });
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
