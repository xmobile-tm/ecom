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
  prices: () => import('@/pages/api/prices/index.page'),
  approvals: () => import('@/pages/api/approvals/index.page'),
  approve: () => import('@/pages/api/approvals/approve.page'),
  reject: () => import('@/pages/api/approvals/reject.page'),
  bulk: () => import('@/pages/api/approvals/bulk.page'),
  own: () => import('@/pages/api/approvals/own.page'),
};

const LOCALES = ['ru', 'en', 'tk', 'tr', 'ch'];

// The plan's section 8, tests 1-4, then bulk and own, through the real routes.
describe('Approvals flow through the HTTP handlers (integration)', () => {
  let prisma: PrismaClient;
  let engine: typeof import('@/lib/suggestions/engine');
  let helper: StaffPrincipal;
  let other: StaffPrincipal;
  let admin: StaffPrincipal;
  let buyer: StaffPrincipal;
  let categoryId = '';
  let categorySlug = '';
  const priceIds: string[] = [];
  const productIds: string[] = [];
  const slugs: string[] = [];
  const brandIds: string[] = [];
  const revalidate = vi.fn<(path: string) => Promise<void>>(async () => {});

  const call = async (
    route: keyof typeof ROUTES,
    who: StaffPrincipal | null,
    {
      method = 'POST',
      body,
      query = {},
    }: {
      method?: RequestMethod;
      body?: object;
      query?: Record<string, string>;
    } = {},
  ) => {
    const handler = (await ROUTES[route]()).default as Handler;
    const { req, res } = createMocks({
      method,
      url: route === 'prices' ? '/api/prices' : `/api/approvals/${route}`,
      body: body as Record<string, unknown>,
      query,
      cookies: {},
      headers: who ? { authorization: `Bearer ${who.accessToken}` } : {},
    });
    Object.assign(res, { revalidate });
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

  /** A save on the prices screen, by whoever. */
  const savePrice = (
    who: StaffPrincipal,
    edit: object,
    id: string = priceIds[0],
  ) =>
    call('prices', who, {
      method: 'PUT',
      body: { pricePairs: [{ id, ...edit }] },
    });

  const amount = (usd: number) => ({
    price: String(usd),
    priceInTmt: String(usd * 20),
  });

  /** A Helper's price change through the real route gate: the card's id. */
  const sent = async (
    edit: object,
    who: StaffPrincipal = helper,
    id: string = priceIds[0],
  ) => {
    const answer = await savePrice(who, edit, id);
    expect(answer.body.code).toBe('SENT_FOR_APPROVAL');
    return answer.body.data.suggestionIds[0] as string;
  };

  const tab = async (
    who: StaffPrincipal,
    name: 'waiting' | 'outdated' | 'history',
  ) =>
    (await call('approvals', who, { method: 'GET', query: { tab: name } })).body
      .data.items as { id: string; [key: string]: unknown }[];

  const livePrice = async (id: string = priceIds[0]) =>
    Number((await prisma.prices.findUniqueOrThrow({ where: { id } })).price);

  const statusOf = async (id: string) =>
    (await prisma.suggestion.findUniqueOrThrow({ where: { id } })).status;

  const waitingCount = () =>
    prisma.suggestion.count({ where: { status: 'WAITING' } });

  const rename = async (index: number, parentId?: string) => {
    const outcome = await engine.suggestChange({
      author: { id: helper.userId, name: 'Ayna' },
      action: 'brand.rename',
      itemType: 'brand',
      itemId: brandIds[index],
      field: 'name',
      newValue: `Flow Renamed ${index}`,
      parentId,
    });
    if (outcome.ok === false) throw new Error(outcome.code);
    return outcome.suggestion.id;
  };

  const resultsById = (answer: { body: { data: { results: unknown[] } } }) =>
    Object.fromEntries(
      (answer.body.data.results as { id: string; ok: boolean }[]).map((r) => [
        r.id,
        r,
      ]),
    );

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    engine = await import('@/lib/suggestions/engine');

    helper = await createStaffPrincipal(prisma, UserRole.HELPER);
    other = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    buyer = await createStaffPrincipal(prisma, UserRole.FREE);
    categorySlug = `flow-category-${Date.now()}`;
    categoryId = (
      await prisma.category.create({
        data: { name: 'Flow Category', slug: categorySlug },
      })
    ).id;
  }, 180_000);

  const clear = async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.product.deleteMany({ where: { id: { in: productIds } } });
    await prisma.prices.deleteMany({ where: { id: { in: priceIds } } });
    await prisma.brand.deleteMany({ where: { id: { in: brandIds } } });
    productIds.length = 0;
    priceIds.length = 0;
    brandIds.length = 0;
    slugs.length = 0;
  };

  beforeEach(async () => {
    await clear();
    revalidate.mockClear();
    for (let i = 0; i < 3; i += 1) {
      /* eslint-disable no-await-in-loop */
      const slug = `flow-product-${i}-${Date.now()}`;
      const product = await prisma.product.create({
        data: { name: `Flow Product ${i}`, slug, categoryId },
      });
      const price = await prisma.prices.create({
        data: {
          name: `Flow Price ${i}`,
          price: '10',
          priceInTmt: '200',
          productId: product.id,
        },
      });
      await prisma.product.update({
        where: { id: product.id },
        data: { price: `[${price.id}]` },
      });
      const brand = await prisma.brand.create({
        data: { name: `Flow Brand ${i}` },
      });
      /* eslint-enable no-await-in-loop */
      slugs.push(slug);
      productIds.push(product.id);
      priceIds.push(price.id);
      brandIds.push(brand.id);
    }
  });

  afterAll(async () => {
    await clear();
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.user.deleteMany({
      where: {
        id: { in: [helper.userId, other.userId, admin.userId, buyer.userId] },
      },
    });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  it('keeps the shop price until an Admin approves', async () => {
    const id = await sent(amount(11));

    expect(await livePrice()).toBe(10);
    expect(await tab(admin, 'waiting')).toEqual([
      expect.objectContaining({ id, status: 'WAITING' }),
    ]);

    expect((await call('approve', admin, { body: { id } })).status).toBe(200);
    expect(await livePrice()).toBe(11);
    const shop = await call('prices', admin, {
      method: 'GET',
      query: { id: priceIds[0] },
    });
    expect(Number(shop.body.data.price)).toBe(11);
  });

  it('shows the Helper why it was rejected', async () => {
    const id = await sent(amount(11));

    await call('reject', admin, { body: { id, reason: 'Too dear' } });

    expect(await livePrice()).toBe(10);
    expect(await tab(helper, 'history')).toEqual([
      expect.objectContaining({ id, status: 'REJECTED', reason: 'Too dear' }),
    ]);
  });

  it('gives a field to one Helper, who may replace their own', async () => {
    const first = await sent(amount(11));

    const refused = await savePrice(other, amount(12));
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({
      code: 'SUGGESTION_HELD',
      data: {
        holderName: (
          await prisma.user.findUniqueOrThrow({
            where: { id: helper.userId },
          })
        ).name,
      },
    });
    expect(await waitingCount()).toBe(1);

    const again = await savePrice(helper, amount(12));
    expect(again.body.data.replaced).toEqual([first]);
    expect(await statusOf(first)).toBe('REPLACED');
    expect(await waitingCount()).toBe(1);
  });

  it('outdates a card only when the Admin edits its field', async () => {
    const id = await sent(amount(11));

    await savePrice(admin, { name: 'Flow Price renamed' });
    expect(await tab(admin, 'waiting')).toEqual([
      expect.objectContaining({ id }),
    ]);

    await savePrice(admin, amount(12));
    expect(await tab(admin, 'waiting')).toEqual([]);
    expect(await tab(admin, 'outdated')).toEqual([
      expect.objectContaining({ id, status: 'OUTDATED' }),
    ]);

    const late = await call('approve', admin, { body: { id } });
    expect(late.body.code).toBe('NOT_WAITING');
    expect(await livePrice()).toBe(12);
  });

  it('still approves after the Admin edits another field', async () => {
    const id = await sent(amount(11));
    await savePrice(admin, { name: 'Flow Price renamed' });

    expect((await call('approve', admin, { body: { id } })).status).toBe(200);
    expect(await livePrice()).toBe(11);
  });

  it('bulk approves what it can and refreshes every page', async () => {
    const small = [
      await sent(amount(11)),
      await sent(amount(11), helper, priceIds[1]),
    ];
    const jump = await sent(amount(20), helper, priceIds[2]);
    const deletion = (
      await call('prices', other, {
        method: 'DELETE',
        query: {
          id: (
            await prisma.prices.create({
              data: {
                id: `flow-loose-${Date.now()}`,
                name: 'Loose',
                price: '1',
              },
            })
          ).id,
        },
      })
    ).body.data.suggestionIds[0];
    const loose = (
      await prisma.suggestion.findUniqueOrThrow({ where: { id: deletion } })
    ).itemId;
    priceIds.push(loose);

    const answer = await call('bulk', admin, {
      body: { action: 'approve', ids: [...small, jump, deletion, 'no-card'] },
    });

    expect(answer.status).toBe(200);
    const results = resultsById(answer);
    small.forEach((id) => {
      expect(results[id]).toMatchObject({
        ok: true,
        card: { id, status: 'APPROVED' },
      });
    });
    [jump, deletion].forEach((id) => {
      expect(results[id]).toMatchObject({
        ok: false,
        code: 'ONE_BY_ONE',
        card: { id, status: 'WAITING' },
      });
    });
    expect(results['no-card']).toEqual({
      id: 'no-card',
      ok: false,
      code: 'NOT_FOUND',
    });
    expect(await livePrice(priceIds[0])).toBe(11);
    expect(await livePrice(priceIds[1])).toBe(11);
    expect(await livePrice(priceIds[2])).toBe(10);
    expect(await livePrice(loose)).toBe(1);

    // Once decided, a deletion says so instead of asking for a separate go.
    await call('reject', admin, { body: { id: deletion } });
    const later = await call('bulk', admin, {
      body: { action: 'approve', ids: [deletion] },
    });
    expect(resultsById(later)[deletion]).toMatchObject({
      code: 'NOT_WAITING',
      card: { status: 'REJECTED' },
    });

    const pages = [`product/${slugs[0]}`, `product/${slugs[1]}`].flatMap(
      (route) => LOCALES.map((locale) => `/${locale}/${route}`),
    );
    const rendered = () => revalidate.mock.calls.map(([path]) => path);
    await vi.waitFor(() =>
      expect(rendered()).toEqual(expect.arrayContaining(pages)),
    );
    // The page both share is not rendered once per approval.
    const shared = `/en/category/${categorySlug}`;
    expect(
      rendered().filter((path) => path === shared).length,
    ).toBeLessThanOrEqual(2);
  });

  it('takes at most 20 at once, from deciders only', async () => {
    const id = await rename(0);
    const ids = [id, ...Array.from({ length: 20 }, (_, i) => `no-${i}`)];

    for (const action of ['approve', 'reject']) {
      // eslint-disable-next-line no-await-in-loop
      const many = await call('bulk', admin, { body: { action, ids } });
      expect(many.status).toBe(400);
      expect(many.body.code).toBe('TOO_MANY_AT_ONCE');
      for (const who of [helper, buyer, null]) {
        // eslint-disable-next-line no-await-in-loop
        const refused = await call('bulk', who, {
          body: { action, ids: [id] },
        });
        expect([401, 403]).toContain(refused.status);
      }
    }
    for (const body of [
      { action: 'approve' },
      { ids: [id], action: 'dismiss' },
    ]) {
      // eslint-disable-next-line no-await-in-loop
      const bad = await call('bulk', admin, { body });
      expect(bad.body.code).toBe('INVALID_REQUEST');
    }
    expect(await statusOf(id)).toBe('WAITING');
  });

  it('bulk rejects with one reason, asking about children', async () => {
    const parent = await rename(0);
    const child = await rename(1, parent);
    const single = await rename(2);
    const reject = (ids: string[], extra: object = {}) =>
      call('bulk', admin, {
        body: { action: 'reject', ids, preset: 'NOT_NEEDED', ...extra },
      });

    const asked = resultsById(await reject([parent, single]));
    expect(asked[parent]).toMatchObject({
      ok: false,
      code: 'HAS_WAITING_CHILDREN',
      waitingChildren: 1,
    });
    expect(asked[single]).toMatchObject({
      ok: true,
      card: { status: 'REJECTED', reason: 'approvalReasonNotNeeded' },
    });

    const both = resultsById(await reject([parent, child]));
    expect(both[parent].ok).toBe(true);
    expect(both[child].ok).toBe(true);

    await prisma.suggestion.deleteMany({});
    const top = await rename(0);
    const under = await rename(1, top);
    expect(
      resultsById(await reject([top], { withChildren: true }))[top].ok,
    ).toBe(true);
    expect(await statusOf(under)).toBe('REJECTED');
  });

  it('keeps the other results when one rejection breaks', async () => {
    const ids = [await rename(0), await rename(1)];
    const { default: dbClient } = await import('@/lib/dbClient');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = vi
      .spyOn(dbClient, '$transaction')
      .mockRejectedValueOnce(new Error('connection lost'));

    const answer = await call('bulk', admin, {
      body: { action: 'reject', ids },
    });
    broken.mockRestore();
    error.mockRestore();

    const results = resultsById(answer);
    expect(results[ids[0]]).toEqual({
      id: ids[0],
      ok: false,
      code: 'ERROR',
    });
    expect(results[ids[1]].ok).toBe(true);
  });

  it('lets the author withdraw or correct their own card only', async () => {
    const id = await sent(amount(11));
    const own = (who: StaffPrincipal | null, body: object) =>
      call('own', who, { body });

    for (const who of [other, admin]) {
      // eslint-disable-next-line no-await-in-loop
      const answer = await own(who, { id, action: 'withdraw' });
      expect(answer.body.code).toBe('NOT_FOUND');
    }
    for (const who of [buyer, null]) {
      // eslint-disable-next-line no-await-in-loop
      expect((await own(who, { id, action: 'withdraw' })).status).toBe(401);
    }
    expect(await statusOf(id)).toBe('WAITING');

    const corrected = await own(helper, {
      id,
      action: 'correct',
      newValue: amount(12),
    });
    expect(corrected.status).toBe(200);
    expect(corrected.body.data).toMatchObject({
      replaced: [id],
      card: { status: 'WAITING', isMine: true, wantedValue: amount(12) },
    });
    const next = corrected.body.data.card.id as string;
    expect(await statusOf(id)).toBe('REPLACED');

    const same = await own(helper, {
      id: next,
      action: 'correct',
      newValue: amount(10),
    });
    expect(same.status).toBe(400);
    expect(same.body.code).toBe('NOTHING_TO_SUGGEST');

    const done = await own(helper, { id: next, action: 'withdraw' });
    expect(done.body.data.card.status).toBe('WITHDRAWN');
    expect(
      (await own(helper, { id: next, action: 'withdraw' })).body.code,
    ).toBe('NOT_WAITING');
    expect(await livePrice()).toBe(10);
  });

  it('answers a malformed correction with a 4xx', async () => {
    const ids = [await sent(amount(11)), await rename(0)];
    ids.push(await sent({ name: 'Flow Price wanted' }, helper, priceIds[1]));
    const values: unknown[] = [
      null,
      7,
      'x',
      [],
      ['a'],
      {},
      { price: 5 },
      { toString: 1 },
      { price: '1e999' },
      'a\u0000b',
    ];
    const error = vi.spyOn(console, 'error');

    for (const id of ids) {
      for (const newValue of values) {
        // A name may really be 'x'.
        if (newValue !== 'x') {
          // eslint-disable-next-line no-await-in-loop
          const { status } = await call('own', helper, {
            body: { id, action: 'correct', newValue },
          });
          expect({ newValue, ok: status >= 400 && status < 500 }).toEqual({
            newValue,
            ok: true,
          });
        }
      }
      // eslint-disable-next-line no-await-in-loop
      const missing = await call('own', helper, {
        body: { id, action: 'correct' },
      });
      expect(missing.body.code).toBe('INVALID_REQUEST');
    }
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
    expect(await waitingCount()).toBe(3);
  });

  it('does not correct a deletion or a category order', async () => {
    const removed = (
      await call('prices', helper, {
        method: 'DELETE',
        query: { id: priceIds[0] },
      })
    ).body.data.suggestionIds[0];
    const child = await prisma.category.create({
      data: {
        name: 'Flow Child',
        slug: `flow-child-${Date.now()}`,
        predecessorId: categoryId,
      },
    });
    const second = await prisma.category.create({
      data: {
        name: 'Flow Child 2',
        slug: `flow-child-2-${Date.now()}`,
        predecessorId: categoryId,
        sortOrder: 1,
      },
    });
    const order = await engine.suggestChange({
      author: { id: helper.userId, name: 'Ayna' },
      action: 'category.reorder',
      itemType: 'category',
      itemId: categoryId,
      field: 'order',
      newValue: [second.id, child.id],
    });
    if (order.ok === false) throw new Error(order.code);

    for (const id of [removed, order.suggestion.id]) {
      // eslint-disable-next-line no-await-in-loop
      const answer = await call('own', helper, {
        body: { id, action: 'correct', newValue: [child.id, second.id] },
      });
      expect(answer.body.code).toBe('REFUSED');
      // eslint-disable-next-line no-await-in-loop
      expect(await statusOf(id)).toBe('WAITING');
    }
    await prisma.category.deleteMany({
      where: { id: { in: [child.id, second.id] } },
    });
  });
});
