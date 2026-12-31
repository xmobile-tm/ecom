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
  category: () => import('@/pages/api/category.page'),
  'category/hierarchy': () => import('@/pages/api/category/hierarchy.page'),
  brand: () => import('@/pages/api/brand/index.page'),
  'approvals/approve': () => import('@/pages/api/approvals/approve.page'),
  'approvals/reject': () => import('@/pages/api/approvals/reject.page'),
  'approvals/bulk': () => import('@/pages/api/approvals/bulk.page'),
};
type Route = keyof typeof ROUTES;

const BOUNDARY = 'newthings';
const PLACEHOLDER = /^new-[0-9a-f-]{36}$/;

const multipart = (fields: Record<string, string>): string =>
  [
    ...Object.entries(fields).map(
      ([name, value]) =>
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}`,
    ),
    `--${BOUNDARY}--`,
  ].join('\r\n');

const named = (en: string) => JSON.stringify({ en });

describe('Helper new categories and brands (integration)', () => {
  let prisma: PrismaClient;
  let helper: StaffPrincipal;
  let admin: StaffPrincipal;
  const revalidate = vi.fn<(path: string) => Promise<void>>(async () => {});

  const call = async (
    route: Route,
    method: RequestMethod,
    {
      who = helper,
      query = {},
      body,
      form,
    }: {
      who?: StaffPrincipal;
      query?: Record<string, string>;
      body?: object;
      form?: Record<string, string>;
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
    Object.assign(res, { revalidate });
    const req = form
      ? Object.assign(Readable.from(Buffer.from(multipart(form))), {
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
    return {
      status: res._getStatusCode(),
      body: JSON.parse(res._getData() as string),
    };
  };

  const newCategory = (en: string, predecessorId?: string) =>
    call('category', 'POST', {
      form: {
        name: named(en),
        ...(predecessorId == null ? {} : { predecessorId }),
      },
    });

  const newBrand = (name: string, who = helper) =>
    call('brand', 'POST', { who, body: { name } });

  /** What a 202 carries: the suggestion and the new thing's placeholder. */
  const sent = ({ status, body }: Awaited<ReturnType<typeof call>>) => {
    expect([status, body.success, body.code]).toEqual([
      202,
      false,
      'SENT_FOR_APPROVAL',
    ]);
    return {
      id: body.data.suggestionIds[0] as string,
      placeholder: body.data.placeholderIds?.[0] as string,
    };
  };

  const approve = (id: string) =>
    call('approvals/approve', 'POST', { who: admin, body: { id } });

  const live = async () => ({
    categories: await prisma.category.findMany({ orderBy: { id: 'asc' } }),
    brands: await prisma.brand.findMany({ orderBy: { id: 'asc' } }),
  });

  const categoryNamed = (en: string) =>
    prisma.category.findFirstOrThrow({ where: { name: { contains: en } } });

  const clean = async () => {
    await prisma.suggestion.deleteMany({});
    const mine = { name: { contains: 'NewThing' } };
    await prisma.category.updateMany({
      where: mine,
      data: { predecessorId: null },
    });
    await prisma.category.deleteMany({ where: mine });
    await prisma.brand.deleteMany({ where: mine });
  };

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    helper = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
  }, 180_000);

  beforeEach(async () => {
    await clean();
    revalidate.mockClear();
  });

  afterAll(async () => {
    await clean();
    await prisma.user.deleteMany({
      where: { id: { in: [helper.userId, admin.userId] } },
    });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  it('creates a category, subcategory and brand only on approval', async () => {
    const before = await live();

    const top = sent(await newCategory('NewThing Top'));
    const sub = sent(await newCategory('NewThing Sub', top.placeholder));
    const brand = sent(await newBrand('NewThing Brand'));

    [top, sub, brand].forEach(({ placeholder }) =>
      expect(placeholder).toMatch(PLACEHOLDER),
    );
    expect(await live()).toEqual(before);

    const early = await approve(sub.id);
    expect([early.status, early.body.code]).toEqual([
      409,
      'PARENT_NOT_APPROVED',
    ]);
    expect(await live()).toEqual(before);

    for (const { id } of [top, sub, brand]) {
      expect((await approve(id)).status).toBe(200);
    }
    const parent = await categoryNamed('NewThing Top');
    expect(await categoryNamed('NewThing Sub')).toMatchObject({
      predecessorId: parent.id,
    });
    expect(
      await prisma.brand.findFirst({ where: { name: 'NewThing Brand' } }),
    ).not.toBeNull();
    await vi.waitFor(() =>
      expect(
        revalidate.mock.calls.some(([path]) => path.includes(parent.slug)),
      ).toBe(true),
    );

    // The placeholder still works afterwards, as the real id.
    const later = sent(await newCategory('NewThing Later', top.placeholder));
    expect((await approve(later.id)).status).toBe(200);
    expect(await categoryNamed('NewThing Later')).toMatchObject({
      predecessorId: parent.id,
    });
  });

  it('approves in bulk with the parent first and revalidates', async () => {
    const top = sent(await newCategory('NewThing Top'));
    const sub = sent(await newCategory('NewThing Sub', top.placeholder));

    const { status, body } = await call('approvals/bulk', 'POST', {
      who: admin,
      body: { ids: [sub.id, top.id], action: 'approve' },
    });

    expect(status).toBe(200);
    expect(body.data.results.map((r: { ok: boolean }) => r.ok)).toEqual([
      true,
      true,
    ]);
    const parent = await categoryNamed('NewThing Top');
    expect(await categoryNamed('NewThing Sub')).toMatchObject({
      predecessorId: parent.id,
    });
    await vi.waitFor(() =>
      expect(
        revalidate.mock.calls.some(([path]) => path.includes(parent.slug)),
      ).toBe(true),
    );
  });

  it('warns about children before rejecting a parent with them', async () => {
    const before = await live();
    const top = sent(await newCategory('NewThing Top'));
    const sub = sent(await newCategory('NewThing Sub', top.placeholder));
    const reject = (withChildren?: boolean) =>
      call('approvals/reject', 'POST', {
        who: admin,
        body: { id: top.id, withChildren },
      });

    const warned = await reject();
    expect([warned.status, warned.body.code]).toEqual([
      409,
      'HAS_WAITING_CHILDREN',
    ]);
    expect(warned.body.data.waitingChildren).toBe(1);
    expect(warned.body.data.dependents).toEqual([
      expect.objectContaining({ id: sub.id, parentIds: [top.id] }),
    ]);

    expect((await reject(true)).status).toBe(200);
    const child = await prisma.suggestion.findUniqueOrThrow({
      where: { id: sub.id },
    });
    expect(child.status).toBe('REJECTED');
    expect(await live()).toEqual(before);
  });

  it('refuses a name already waiting or live', async () => {
    sent(await newCategory('NewThing Twice'));
    sent(await newBrand('NewThing Brand'));
    for (const again of [
      await newCategory('NewThing Twice'),
      await newBrand('NewThing Brand'),
    ]) {
      expect([again.status, again.body.code]).toEqual([409, 'SUGGESTION_HELD']);
    }

    await prisma.suggestion.deleteMany({});
    expect((await newBrand('NewThing Live', admin)).status).toBe(201);
    const made = await call('category', 'POST', {
      who: admin,
      form: { name: named('NewThing Live') },
    });
    expect(made.status).toBe(200);
    for (const again of [
      await newCategory('NewThing Live'),
      await newBrand('NewThing Live'),
    ]) {
      expect([again.status, again.body.code]).toEqual([
        400,
        'SUGGESTION_INVALID',
      ]);
    }
    expect(await prisma.suggestion.count()).toBe(0);
  });

  it('folds edits of a waiting category and brand into their creation', async () => {
    const category = sent(await newCategory('NewThing Draft'));
    const brand = sent(await newBrand('NewThing Draft'));

    const renamed = sent(
      await call('category', 'PUT', {
        query: { categoryId: category.placeholder },
        form: { name: named('NewThing Final') },
      }),
    );
    const popular = sent(
      await call('category/hierarchy', 'POST', {
        body: {
          action: 'setPopular',
          categoryId: category.placeholder,
          popular: true,
        },
      }),
    );
    const rebranded = sent(
      await call('brand', 'PUT', {
        body: { id: brand.placeholder, name: 'NewThing Final' },
      }),
    );

    expect(renamed.placeholder).toBe(category.placeholder);
    expect(popular.placeholder).toBe(category.placeholder);
    expect(rebranded.placeholder).toBe(brand.placeholder);
    expect(
      await prisma.suggestion.count({ where: { status: 'WAITING' } }),
    ).toBe(2);
    expect((await approve(popular.id)).status).toBe(200);
    expect((await approve(rebranded.id)).status).toBe(200);
    expect(await categoryNamed('NewThing Final')).toMatchObject({
      popular: true,
    });
    expect(
      await prisma.brand.findFirst({ where: { name: 'NewThing Final' } }),
    ).not.toBeNull();
  });

  it('moves a live category under a waiting one after its approval', async () => {
    const existing = await call('category', 'POST', {
      who: admin,
      form: { name: named('NewThing Existing') },
    });
    const top = sent(await newCategory('NewThing Top'));
    const move = sent(
      await call('category/hierarchy', 'POST', {
        body: {
          action: 'setParent',
          categoryId: existing.body.data.id,
          newPredecessorId: top.placeholder,
        },
      }),
    );
    expect(move.placeholder).toBeUndefined();

    expect((await approve(move.id)).body.code).toBe('PARENT_NOT_APPROVED');
    expect((await approve(top.id)).status).toBe(200);
    expect((await approve(move.id)).status).toBe(200);
    expect(await categoryNamed('NewThing Existing')).toMatchObject({
      predecessorId: (await categoryNamed('NewThing Top')).id,
    });
  });
});
