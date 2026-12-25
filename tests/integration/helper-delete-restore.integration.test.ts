import { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks, RequestMethod } from 'node-mocks-http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal, StaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;

const ROUTES = {
  product: () => import('@/pages/api/product/index.page'),
  'product/deleted': () => import('@/pages/api/product/deleted.page'),
  'product/restore': () => import('@/pages/api/product/restore.page'),
  category: () => import('@/pages/api/category.page'),
  'approvals/approve': () => import('@/pages/api/approvals/approve.page'),
  'approvals/reject': () => import('@/pages/api/approvals/reject.page'),
};
type Route = keyof typeof ROUTES;

const RUN = `hdel${Date.now()}`;

describe('Helper delete and restore routes (integration)', () => {
  let prisma: PrismaClient;
  let helper: StaffPrincipal;
  let other: StaffPrincipal;
  let admin: StaffPrincipal;
  let buyer: StaffPrincipal;
  let brandId: string;
  let topId: string;
  let subId: string;
  let spareId: string;
  let productId: string;
  let n = 0;

  const call = async (
    route: Route,
    {
      who = helper,
      method = 'POST',
      body,
      query = {},
    }: {
      who?: StaffPrincipal;
      method?: RequestMethod;
      body?: object;
      query?: Record<string, string>;
    },
  ) => {
    const handler = (await ROUTES[route]()).default as Handler;
    const { req, res } = createMocks({
      method,
      url: `/api/${route}`,
      body: body as Record<string, unknown>,
      query,
      cookies: {},
      headers: { authorization: `Bearer ${who.accessToken}` },
    });
    Object.assign(res, { revalidate: async () => {} });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    return {
      status: res._getStatusCode(),
      body: JSON.parse(res._getData() as string),
    };
  };

  const deleteProduct = (id = productId, who = helper) =>
    call('product', { who, method: 'DELETE', query: { productId: id } });
  const deleteCategory = (id = topId, who = helper) =>
    call('category', { who, method: 'DELETE', query: { categoryId: id } });
  const restore = (body: object = {}, who = helper) =>
    call('product/restore', { who, body: { productId, ...body } });
  const deletedList = (who = helper, query: Record<string, string> = {}) =>
    call('product/deleted', { who, method: 'GET', query });

  const sent = ({ status, body }: Awaited<ReturnType<typeof call>>) => {
    expect([status, body.code]).toEqual([202, 'SENT_FOR_APPROVAL']);
    return body.data.suggestionIds[0] as string;
  };
  const approve = async (id: string) => {
    const { body } = await call('approvals/approve', {
      who: admin,
      body: { id },
    });
    expect(body.success).toBe(true);
  };

  const productRow = () =>
    prisma.product.findUniqueOrThrow({ where: { id: productId } });
  const categoryRow = (id: string) =>
    prisma.category.findUniqueOrThrow({ where: { id } });
  const waiting = () =>
    prisma.suggestion.findMany({ where: { status: 'WAITING' } });

  const category = async (name: string, predecessorId?: string) =>
    (
      await prisma.category.create({
        data: {
          name: JSON.stringify({ en: `${RUN} ${name}` }),
          slug: `${RUN}-${n}-${name}`,
          predecessorId,
        },
      })
    ).id;

  const clean = async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.product.deleteMany({ where: { slug: { startsWith: RUN } } });
    await prisma.category.deleteMany({ where: { slug: { startsWith: RUN } } });
  };

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    helper = await createStaffPrincipal(prisma, UserRole.HELPER);
    other = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    buyer = await createStaffPrincipal(prisma, UserRole.FREE);
    brandId = (await prisma.brand.create({ data: { name: `${RUN} Brand` } }))
      .id;
  }, 180_000);

  beforeEach(async () => {
    await clean();
    n += 1;
    topId = await category('Top');
    subId = await category('Sub', topId);
    spareId = await category('Spare');
    productId = (
      await prisma.product.create({
        data: {
          name: JSON.stringify({ en: `${RUN} Phone` }),
          slug: `${RUN}-${n}-phone`,
          categoryId: subId,
          brandId,
          imgUrls: ['phone.jpg'],
        },
      })
    ).id;
  });

  afterAll(async () => {
    await clean();
    await prisma.brand.delete({ where: { id: brandId } });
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

  it('sends a Helper delete for approval and applies it on approval', async () => {
    const id = sent(await deleteProduct());
    expect((await productRow()).deletedAt).toBeNull();
    expect(await waiting()).toMatchObject([
      { id, action: 'product.delete', itemId: productId },
    ]);

    await approve(id);
    expect((await productRow()).deletedAt).not.toBeNull();
    // Already deleted reads as never there, as for an admin.
    expect((await deleteProduct()).status).toBe(404);
    expect((await deleteProduct(`${RUN}-none`)).status).toBe(404);
    expect((await deleteCategory(`${RUN}-none`)).status).toBe(404);
  });

  it('keeps everything when a category delete is rejected', async () => {
    const id = sent(await deleteCategory());
    const { body } = await call('approvals/reject', {
      who: admin,
      body: { id, preset: 'NOT_NEEDED' },
    });
    expect(body.success).toBe(true);
    expect((await categoryRow(topId)).deletedAt).toBeNull();
    expect((await productRow()).deletedAt).toBeNull();

    await approve(sent(await deleteCategory()));
    expect((await categoryRow(subId)).deletedAt).not.toBeNull();
    expect((await productRow()).deletedAt).not.toBeNull();
  });

  it('refuses a delete while a change waits, and changes while it waits', async () => {
    sent(await deleteProduct());
    const blocked = await deleteCategory(topId, other);
    expect([blocked.status, blocked.body.code]).toEqual([
      409,
      'SUGGESTION_BLOCKED',
    ]);
    await prisma.suggestion.deleteMany({});

    sent(await deleteCategory());
    const inside = await deleteProduct(productId, other);
    expect([inside.status, inside.body.code]).toEqual([
      409,
      'SUGGESTION_BLOCKED',
    ]);
    expect(await waiting()).toHaveLength(1);
  });

  it('deletes directly for an admin and refuses a customer', async () => {
    for (const answer of [
      await deleteProduct(productId, buyer),
      await deleteCategory(topId, buyer),
      await deletedList(buyer),
      await restore({}, buyer),
    ]) {
      expect(answer.status).toBe(401);
    }
    expect((await productRow()).deletedAt).toBeNull();

    expect((await deleteProduct(productId, admin)).status).toBe(200);
    expect((await productRow()).deletedAt).not.toBeNull();
    expect((await deleteCategory(topId, admin)).status).toBe(200);
    expect(await waiting()).toEqual([]);
  });

  it('lists deleted products with what a restore needs', async () => {
    await deleteCategory(topId, admin);
    const mine = async (who = helper) => {
      const { status, body } = await deletedList(who);
      expect(status).toBe(200);
      return body.data.products.find(
        (product: { id: string }) => product.id === productId,
      );
    };

    expect(await mine(admin)).toMatchObject({
      name: JSON.stringify({ en: `${RUN} Phone` }),
      imgUrl: 'phone.jpg',
      category: {
        id: subId,
        deleted: true,
        path: [
          JSON.stringify({ en: `${RUN} Top` }),
          JSON.stringify({ en: `${RUN} Sub` }),
        ],
      },
      brand: { id: brandId, name: `${RUN} Brand` },
      waitingRestore: null,
    });
    const id = sent(await restore({ categoryId: spareId }));
    expect((await mine()).waitingRestore).toMatchObject({
      suggestionId: id,
      authorId: helper.userId,
    });
    const second = await deletedList(admin, { page: '1000' });
    expect(second.body.data).toMatchObject({ products: [], hasMore: false });
    expect((await deletedList(admin, { page: '0' })).status).toBe(400);
  });

  it('restores directly for an admin, into another category when gone', async () => {
    expect((await restore({}, admin)).body.message).toBe('productNotDeleted');
    await deleteCategory(topId, admin);

    const refused = await restore({}, admin);
    expect([refused.status, refused.body.message]).toEqual([
      404,
      'Category not found',
    ]);
    expect((await restore({ categoryId: spareId }, admin)).status).toBe(200);
    expect(await productRow()).toMatchObject({
      deletedAt: null,
      categoryId: spareId,
    });
  });

  it('restores for a Helper only after approval', async () => {
    const live = await restore();
    expect([live.status, live.body.message]).toEqual([
      409,
      'productNotDeleted',
    ]);
    await deleteCategory(topId, admin);

    const refused = await restore();
    expect([refused.status, refused.body.message]).toEqual([
      404,
      'Category not found',
    ]);
    const id = sent(await restore({ categoryId: spareId }));
    expect((await productRow()).deletedAt).not.toBeNull();
    const held = await restore({ categoryId: spareId }, other);
    expect([held.status, held.body.code]).toEqual([409, 'SUGGESTION_HELD']);

    await approve(id);
    expect(await productRow()).toMatchObject({
      deletedAt: null,
      categoryId: spareId,
    });
  });

  it('takes back a new category instead of deleting it', async () => {
    const make = async (name: string, predecessorId?: string) => {
      // The category route only reads multipart forms.
      const { suggestChange } = await import('@/lib/suggestions/engine');
      const placeholder = `new-${crypto.randomUUID()}`;
      const outcome = await suggestChange({
        author: { id: helper.userId, name: 'Helper' },
        action: 'category.create',
        itemType: 'category',
        itemId: placeholder,
        field: 'create',
        newValue: {
          name: JSON.stringify({ en: `${RUN} ${name}` }),
          predecessorId: predecessorId ?? null,
          popular: false,
        },
      });
      expect(outcome.ok).toBe(true);
      return placeholder;
    };
    const parent = await make('New');
    const child = await make('NewChild', parent);

    const blocked = await deleteCategory(parent);
    expect([blocked.status, blocked.body.code]).toEqual([
      409,
      'SUGGESTION_BLOCKED',
    ]);
    expect((await deleteCategory(child)).status).toBe(200);
    expect((await deleteCategory(parent)).status).toBe(200);
    expect(await waiting()).toEqual([]);
  });
});
