import { Readable } from 'node:stream';

import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks } from 'node-mocks-http';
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
  'product/move': () => import('@/pages/api/product/move.page'),
  'prices/bulk': () => import('@/pages/api/prices/bulk.page'),
  category: () => import('@/pages/api/category.page'),
  'approvals/bulk': () => import('@/pages/api/approvals/bulk.page'),
};
type Route = keyof typeof ROUTES;

const BOUNDARY = 'bulkchanges';
const MARK = 'BulkChange';

describe('Helper bulk moves and price sheet uploads (integration)', () => {
  let prisma: PrismaClient;
  let helper: StaffPrincipal;
  let other: StaffPrincipal;
  let admin: StaffPrincipal;
  let buyer: StaffPrincipal;
  let rateId: number;
  const revalidate = vi.fn().mockResolvedValue(undefined);

  const call = async (
    route: Route,
    {
      who = helper,
      body,
      form,
    }: { who?: StaffPrincipal; body?: object; form?: Record<string, string> },
  ) => {
    const handler = (await ROUTES[route]()).default as Handler;
    const { req: mock, res } = createMocks({
      method: 'POST',
      url: `/api/${route}`,
      body: body as Record<string, unknown>,
      cookies: {},
      headers: {
        authorization: `Bearer ${who.accessToken}`,
        ...(form
          ? { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` }
          : {}),
      },
    });
    Object.assign(res, { revalidate });
    const payload = [
      ...Object.entries(form ?? {}).map(
        ([name, value]) =>
          `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}`,
      ),
      `--${BOUNDARY}--`,
    ].join('\r\n');
    const req = form
      ? Object.assign(Readable.from(Buffer.from(payload)), {
          url: mock.url,
          method: 'POST',
          headers: mock.headers,
          query: mock.query,
          cookies: {},
        })
      : mock;
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    return {
      status: res._getStatusCode(),
      body: JSON.parse(res._getData() as string),
    };
  };

  const category = (name: string) =>
    prisma.category.create({
      data: {
        name: `${MARK} ${name}`,
        slug: `${MARK}-${name}-${Date.now()}`.toLowerCase(),
      },
    });

  const product = (name: string, categoryId: string) =>
    prisma.product.create({
      data: {
        name: `${MARK} ${name}`,
        slug: `${MARK}-${name}-${Date.now()}`.toLowerCase(),
        categoryId,
      },
    });

  /** Two products in one category, one in another, and a third to move to. */
  const shelves = async () => {
    const [from, also, to] = await Promise.all(
      ['From', 'Also', 'To'].map(category),
    );
    const products = [
      await product('One', from.id),
      await product('Two', from.id),
      await product('Three', also.id),
    ];
    return { from, also, to, products, ids: products.map((p) => p.id) };
  };

  const categoriesOf = async (ids: string[]) => {
    const rows = await prisma.product.findMany({ where: { id: { in: ids } } });
    return ids.map((id) => rows.find((row) => row.id === id)!.categoryId);
  };

  const move = (productIds: string[], categoryId: string, who = helper) =>
    call('product/move', { who, body: { productIds, categoryId } });

  const approve = (ids: string[]) =>
    call('approvals/bulk', { who: admin, body: { ids, action: 'approve' } });

  const waiting = () =>
    prisma.suggestion.findMany({
      where: { status: 'WAITING' },
      orderBy: { createdAt: 'asc' },
    });

  const price = (name: string, data: object = {}) =>
    prisma.prices.create({
      data: {
        name: `${MARK} ${name}`,
        price: '10',
        priceInTmt: '200',
        displayPriceTmt: '200',
        dollarRateId: rateId,
        ...data,
      },
    });

  const prices = () =>
    prisma.prices.findMany({
      where: { name: { startsWith: MARK } },
      orderBy: { name: 'asc' },
    });

  type Row = { row: number; id: string; usd: string; tmt: string };

  /** Previews the rows, then applies them the way the page does. */
  const upload = async (rows: Row[], who = helper) => {
    const preview = await call('prices/bulk', {
      who,
      body: { dryRun: true, rows },
    });
    const expected = preview.body.data.changes.map(
      ({ id, from }: { id: string; from: object }) => ({ id, ...from }),
    );
    const applied = await call('prices/bulk', {
      who,
      body: { dryRun: false, rows, expected },
    });
    return { preview, applied };
  };

  const clean = async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.product.deleteMany({ where: { name: { contains: MARK } } });
    await prisma.category.deleteMany({ where: { name: { contains: MARK } } });
    await prisma.prices.deleteMany({ where: { name: { startsWith: MARK } } });
  };

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    helper = await createStaffPrincipal(prisma, UserRole.HELPER);
    other = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    buyer = await createStaffPrincipal(prisma, UserRole.FREE);
    rateId = (
      await prisma.dollarRate.create({ data: { name: MARK, rate: 20 } })
    ).id;
  }, 180_000);

  beforeEach(async () => {
    await clean();
    await prisma.dollarRate.update({
      where: { id: rateId },
      data: { rate: 20 },
    });
    revalidate.mockClear();
  });

  afterAll(async () => {
    await clean();
    await prisma.dollarRate.delete({ where: { id: rateId } });
    await prisma.user.deleteMany({
      where: {
        id: {
          in: [helper.userId, other.userId, admin.userId, buyer.userId],
        },
      },
    });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  const rendered = () => revalidate.mock.calls.map(([path]) => path as string);

  it('stores a Helper move as one line per product in one group', async () => {
    const { to, from, also, ids } = await shelves();

    const { status, body } = await move(ids, to.id);

    expect([status, body.code]).toEqual([202, 'SENT_FOR_APPROVAL']);
    const rows = await waiting();
    expect(rows.map((row) => [row.itemId, row.field, row.newValue])).toEqual(
      ids.map((id) => [id, 'categoryId', to.id]),
    );
    expect(new Set(rows.map((row) => row.groupId)).size).toBe(1);
    expect(await categoriesOf(ids)).toEqual([from.id, from.id, also.id]);
  });

  it('leaves unticked lines waiting and refreshes old and new pages', async () => {
    const { to, from, also, products, ids } = await shelves();
    const { body } = await move(ids, to.id);
    const [first, , third] = body.data.suggestionIds as string[];

    const answer = await approve([first, third]);

    expect(answer.body.data.results.map((r: { ok: boolean }) => r.ok)).toEqual([
      true,
      true,
    ]);
    expect(await categoriesOf(ids)).toEqual([to.id, from.id, to.id]);
    expect((await waiting()).map((row) => row.itemId)).toEqual([ids[1]]);
    await vi.waitFor(() => {
      [from.slug, also.slug, to.slug, products[0].slug, products[2].slug]
        .map((slug) => `/${slug}`)
        .forEach((end) =>
          expect(rendered().some((path) => path.endsWith(end))).toBe(true),
        );
    });
  });

  it('moves into a category that still waits, approved after it', async () => {
    const { ids } = await shelves();
    const made = await call('category', {
      form: { name: JSON.stringify({ en: `${MARK} New` }) },
    });
    const [placeholder] = made.body.data.placeholderIds;

    const { status, body } = await move(ids, placeholder);
    expect(status).toBe(202);
    const answer = await approve([
      ...body.data.suggestionIds,
      ...made.body.data.suggestionIds,
    ]);

    expect(answer.body.data.results.every((r: { ok: boolean }) => r.ok)).toBe(
      true,
    );
    const created = await prisma.category.findFirstOrThrow({
      where: { name: { contains: `${MARK} New` } },
    });
    expect(await categoriesOf(ids)).toEqual(ids.map(() => created.id));
  });

  it('stores nothing when a line is held, missing or has no category', async () => {
    const { to, from, ids } = await shelves();
    await move([ids[1]], to.id, other);

    const held = await move(ids, from.id, helper);
    // Two are in "From" already; the third is free, so it alone would go.
    expect(held.status).toBe(202);
    await prisma.suggestion.deleteMany({ where: { authorId: helper.userId } });

    const taken = await move(ids, to.id);
    expect([taken.status, taken.body.code]).toEqual([409, 'SUGGESTION_HELD']);
    const missing = await move([ids[0], 'nope'], to.id);
    expect(missing.status).toBe(404);
    const nowhere = await move([ids[0]], 'nope');
    expect([nowhere.status, nowhere.body.code]).toEqual([
      400,
      'SUGGESTION_INVALID',
    ]);
    const same = await move([ids[0]], from.id);
    expect(same.body.code).toBe('SUGGESTION_NOTHING_CHANGED');

    expect(
      (await waiting()).filter((row) => row.authorId === helper.userId),
    ).toEqual([]);
  });

  it('moves at once for an Admin and refuses customers', async () => {
    const { to, from, also, ids } = await shelves();

    expect((await move(ids, to.id, buyer)).status).toBe(401);
    expect((await move(ids, 'nope', admin)).status).toBe(404);
    const tooMany = Array.from({ length: 51 }, (_, i) => `id${i}`);
    expect((await move(tooMany, to.id, admin)).status).toBe(400);
    expect(await categoriesOf(ids)).toEqual([from.id, from.id, also.id]);

    const { status, body } = await move([...ids, 'nope'], to.id, admin);

    expect(status).toBe(200);
    expect(body.data.results.map((r: { result: string }) => r.result)).toEqual([
      'moved',
      'moved',
      'moved',
      'notFound',
    ]);
    expect(await categoriesOf(ids)).toEqual(ids.map(() => to.id));
    expect(await waiting()).toEqual([]);
  });

  it('turns a price sheet into suggestions, priced at approval', async () => {
    const derived = await price('A derived');
    const typed = await price('B typed');
    const pinned = await price('C pinned', {
      priceInTmt: '999',
      displayPriceTmt: '999',
    });
    const same = await price('D same');
    const before = await prices();

    const { preview, applied } = await upload([
      { row: 2, id: derived.id, usd: '11', tmt: '' },
      { row: 3, id: typed.id, usd: '11', tmt: '250' },
      // New dollars, the typed manat figure kept as it is.
      { row: 4, id: pinned.id, usd: '11', tmt: '999' },
      { row: 5, id: same.id, usd: '10', tmt: '' },
    ]);

    expect(preview.body.data.changes).toHaveLength(3);
    expect([applied.status, applied.body.code]).toEqual([
      202,
      'SENT_FOR_APPROVAL',
    ]);
    expect(await prices()).toEqual(before);
    const rows = await waiting();
    expect(new Set(rows.map((row) => row.groupId)).size).toBe(1);
    expect(rows.map((row) => [row.action, row.newValue])).toEqual([
      ['price.edit', { price: '11' }],
      [
        'price.edit',
        { price: '11', priceInTmt: '250', displayPriceTmt: '250' },
      ],
      [
        'price.edit',
        { price: '11', priceInTmt: '999', displayPriceTmt: '999' },
      ],
    ]);

    await prisma.dollarRate.update({
      where: { id: rateId },
      data: { rate: 22 },
    });
    const answer = await approve(rows.map((row) => row.id));

    expect(
      answer.body.data.results.map((r: { code?: string }) => r.code),
    ).toEqual([undefined, undefined, undefined]);
    expect((await prices()).map((p) => [p.price, p.priceInTmt])).toEqual([
      ['11', '242'],
      ['11', '250'],
      ['11', '999'],
      ['10', '200'],
    ]);
  });

  it('keeps the stale check and the waiting limit for a sheet', async () => {
    const one = await price('Stale');
    const rows = [{ row: 2, id: one.id, usd: '11', tmt: '' }];
    const stale = await call('prices/bulk', {
      body: {
        dryRun: false,
        rows,
        expected: [{ id: one.id, usd: '9', tmt: '200' }],
      },
    });
    expect(stale.body.data.errors).toMatchObject([{ code: 'stale' }]);

    await prisma.prices.createMany({
      data: Array.from({ length: 301 }, (_, i) => ({
        name: `${MARK} many ${i}`,
        price: '10',
        priceInTmt: '200',
        dollarRateId: rateId,
      })),
    });
    const many = (await prices()).map((p, i) => ({
      row: i + 2,
      id: p.id,
      usd: '12',
      tmt: '',
    }));
    const { applied } = await upload(many);
    expect([applied.status, applied.body.code]).toEqual([
      429,
      'SUGGESTION_LIMIT',
    ]);
    expect(await waiting()).toEqual([]);
  });
});
