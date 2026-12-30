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
  approve: () => import('@/pages/api/approvals/approve.page'),
  reject: () => import('@/pages/api/approvals/reject.page'),
  dismiss: () => import('@/pages/api/approvals/dismiss.page'),
};
type Route = keyof typeof ROUTES;

describe('Approvals decisions API (integration)', () => {
  let prisma: PrismaClient;
  let engine: typeof import('@/lib/suggestions/engine');
  let helper: StaffPrincipal;
  let admin: StaffPrincipal;
  let superuser: StaffPrincipal;
  let buyer: StaffPrincipal;
  const brandIds: string[] = [];
  let priceId = '';

  const call = async (
    route: Route,
    who: StaffPrincipal | null,
    body: object,
    method: RequestMethod = 'POST',
  ) => {
    const handler = (await ROUTES[route]()).default as Handler;
    const { req, res } = createMocks({
      method,
      url: `/api/approvals/${route}`,
      body,
      cookies: {},
      headers: who ? { authorization: `Bearer ${who.accessToken}` } : {},
    });
    Object.assign(res, { revalidate: vi.fn().mockResolvedValue(undefined) });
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

  const suggest = async (
    action: string,
    itemType: string,
    itemId: string,
    field: string,
    newValue: unknown,
    parentId?: string,
  ) => {
    const outcome = await engine.suggestChange({
      author: { id: helper.userId, name: 'Ayna' },
      action,
      itemType,
      itemId,
      field,
      newValue,
      parentId,
    });
    if (outcome.ok === false) throw new Error(outcome.code);
    return outcome.suggestion;
  };

  const suggestAmount = (usd: string) =>
    suggest('price.edit', 'price', priceId, 'amount', {
      price: usd,
      priceInTmt: String(Number(usd) * 20),
    });

  const suggestRename = (index: number, parentId?: string) =>
    suggest(
      'brand.rename',
      'brand',
      brandIds[index],
      'name',
      `Decide Renamed ${index}`,
      parentId,
    );

  const livePrice = async () =>
    Number(
      (await prisma.prices.findUniqueOrThrow({ where: { id: priceId } })).price,
    );

  const brandName = async (index: number) =>
    (
      await prisma.brand.findUniqueOrThrow({
        where: { id: brandIds[index] },
      })
    ).name;

  const stored = (id: string) =>
    prisma.suggestion.findUniqueOrThrow({ where: { id } });

  const locksOf = (suggestionId: string) =>
    prisma.suggestionLock.count({ where: { suggestionId } });

  const activityOf = async (suggestionId: string) =>
    (await prisma.adminActivity.findMany()).filter(
      (entry) =>
        (entry.meta as { suggestionId?: string } | null)?.suggestionId ===
        suggestionId,
    );

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    engine = await import('@/lib/suggestions/engine');

    helper = await createStaffPrincipal(prisma, UserRole.HELPER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    superuser = await createStaffPrincipal(prisma, UserRole.SUPERUSER);
    buyer = await createStaffPrincipal(prisma, UserRole.FREE);
  }, 180_000);

  beforeEach(async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.brand.deleteMany({ where: { id: { in: brandIds } } });
    brandIds.length = 0;
    for (let i = 0; i < 3; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const brand = await prisma.brand.create({
        data: { name: `Decide Brand ${i}` },
      });
      brandIds.push(brand.id);
    }
    await prisma.prices.deleteMany({ where: { id: priceId } });
    priceId = (
      await prisma.prices.create({
        data: { name: 'Decide Price', price: '10', priceInTmt: '200' },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.suggestion.deleteMany({});
    await prisma.prices.deleteMany({ where: { id: priceId } });
    await prisma.brand.deleteMany({ where: { id: { in: brandIds } } });
    await prisma.user.deleteMany({
      where: {
        id: {
          in: [helper.userId, admin.userId, superuser.userId, buyer.userId],
        },
      },
    });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  it('lets only an Admin or Superuser decide, by POST', async () => {
    const row = await suggestRename(0);

    for (const route of Object.keys(ROUTES) as Route[]) {
      // eslint-disable-next-line no-await-in-loop
      const refused = await call(route, helper, { id: row.id });
      expect(refused.status).toBe(403);
      expect(refused.body.code).toBe('HELPER_NEEDS_APPROVAL');
      for (const who of [buyer, null]) {
        // eslint-disable-next-line no-await-in-loop
        const { status, body } = await call(route, who, { id: row.id });
        expect(status).toBe(401);
        expect(body.data).toBeUndefined();
      }
      // eslint-disable-next-line no-await-in-loop
      expect((await call(route, admin, {}, 'GET')).status).toBe(405);
      // eslint-disable-next-line no-await-in-loop
      expect((await call(route, admin, {})).body.code).toBe('INVALID_REQUEST');
      // eslint-disable-next-line no-await-in-loop
      const missing = await call(route, admin, { id: 'no-such-card' });
      expect(missing.status).toBe(404);
      expect(missing.body.code).toBe('NOT_FOUND');
    }
    expect((await stored(row.id)).status).toBe('WAITING');
    expect(await brandName(0)).toBe('Decide Brand 0');
  });

  it('makes the change live once, however often it is approved', async () => {
    const row = await suggestRename(0);

    const first = await call('approve', admin, { id: row.id });

    expect(first.status).toBe(200);
    expect(first.body.data.card).toMatchObject({
      id: row.id,
      status: 'APPROVED',
      actions: { approve: false, reject: false },
    });
    expect(await brandName(0)).toBe('Decide Renamed 0');
    expect((await stored(row.id)).deciderId).toBe(admin.userId);
    expect(await locksOf(row.id)).toBe(0);

    const again = await call('approve', admin, { id: row.id });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({
      code: 'NOT_WAITING',
      data: { card: { id: row.id, status: 'APPROVED' } },
    });
    expect(await activityOf(row.id)).toHaveLength(1);
  });

  it('lets the first of two admins at once win', async () => {
    const row = await suggestAmount('11');

    const answers = await Promise.all([
      call('approve', admin, { id: row.id }),
      call('approve', superuser, { id: row.id }),
    ]);

    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expect(answers.find((a) => a.status === 409)!.body.code).toBe(
      'NOT_WAITING',
    );
    expect(await livePrice()).toBe(11);
    expect(await activityOf(row.id)).toHaveLength(1);
  });

  it('asks for confirmation of a big price jump', async () => {
    const row = await suggestAmount('20');

    for (const confirmed of [undefined, 'true', 1]) {
      // eslint-disable-next-line no-await-in-loop
      const asked = await call('approve', admin, { id: row.id, confirmed });
      expect(asked.status).toBe(409);
      expect(asked.body).toMatchObject({
        code: 'CONFIRM_REQUIRED',
        data: { card: { status: 'WAITING', needsConfirm: true } },
      });
    }
    expect(await livePrice()).toBe(10);

    const done = await call('approve', admin, {
      id: row.id,
      confirmed: true,
    });
    expect(done.status).toBe(200);
    expect(await livePrice()).toBe(20);
  });

  it('keeps the card with the reason when applying is refused', async () => {
    const row = await suggestRename(0);
    await prisma.brand.update({
      where: { id: brandIds[1] },
      data: { name: 'Decide Renamed 0' },
    });

    const { status, body } = await call('approve', admin, { id: row.id });

    expect(status).toBe(422);
    expect(body.code).toBe('APPLY_REFUSED');
    expect(body.data.reason).toBeTruthy();
    expect(body.data.card).toMatchObject({
      status: 'WAITING',
      failureReason: body.data.reason,
    });
    expect(await brandName(0)).toBe('Decide Brand 0');
  });

  it("outdates a card the Admin's own edit overtook", async () => {
    const row = await suggestAmount('11');
    await prisma.prices.update({
      where: { id: priceId },
      data: { price: '15' },
    });

    const { status, body } = await call('approve', admin, { id: row.id });

    expect(status).toBe(409);
    expect(body).toMatchObject({
      code: 'OUTDATED',
      data: { card: { status: 'OUTDATED', actions: { dismiss: true } } },
    });
    expect(await livePrice()).toBe(15);

    const dismissed = await call('dismiss', admin, { id: row.id });
    expect(dismissed.status).toBe(200);
    expect(dismissed.body.data.card.dismissed).toBe(true);
    expect((await call('dismiss', admin, { id: row.id })).body.code).toBe(
      'NOT_WAITING',
    );
  });

  it('dismisses only outdated, failed and stuck cards', async () => {
    const row = await suggestRename(0);

    const refused = await call('dismiss', admin, { id: row.id });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('NOT_WAITING');
    expect((await stored(row.id)).dismissedAt).toBeNull();

    await prisma.suggestion.update({
      where: { id: row.id },
      data: {
        status: 'APPLYING',
        applyingSince: new Date(Date.now() - 60 * 60 * 1000),
      },
    });
    const done = await call('dismiss', admin, { id: row.id });
    expect(done.status).toBe(200);
    expect(done.body.data.card).toMatchObject({
      status: 'FAILED',
      dismissed: true,
    });
  });

  it('rejects with a preset or typed reason and frees the field', async () => {
    const preset = await suggestRename(0);
    const typed = await suggestRename(1);
    const silent = await suggestRename(2);

    const first = await call('reject', admin, {
      id: preset.id,
      preset: 'WRONG_PRICE',
    });
    await call('reject', superuser, {
      id: typed.id,
      preset: 'NOT_NEEDED',
      reason: '  Spell it in full  ',
    });
    await call('reject', admin, { id: silent.id, reason: '   ' });

    expect(first.status).toBe(200);
    expect(first.body.data.card).toMatchObject({
      status: 'REJECTED',
      reason: 'approvalReasonWrongPrice',
    });
    expect((await stored(typed.id)).reason).toBe('Spell it in full');
    expect((await stored(silent.id)).reason).toBeNull();
    expect(await locksOf(preset.id)).toBe(0);
    expect(await brandName(0)).toBe('Decide Brand 0');
    expect((await suggestRename(0)).status).toBe('WAITING');

    for (const bad of [{ preset: 'UGLY' }, { reason: 'x'.repeat(501) }]) {
      // eslint-disable-next-line no-await-in-loop
      const { status } = await call('reject', admin, {
        id: preset.id,
        ...bad,
      });
      expect(status).toBe(400);
    }
  });

  it('warns before rejecting a card others depend on', async () => {
    const parent = await suggestRename(0);
    const child = await suggestRename(1, parent.id);

    const warned = await call('reject', admin, { id: parent.id });

    expect(warned.status).toBe(409);
    expect(warned.body).toMatchObject({
      code: 'HAS_WAITING_CHILDREN',
      data: {
        waitingChildren: 1,
        card: { status: 'WAITING' },
        dependents: [{ id: child.id, parentIds: [parent.id] }],
      },
    });
    expect((await stored(parent.id)).status).toBe('WAITING');
    expect((await stored(child.id)).status).toBe('WAITING');

    const grandchild = await suggestRename(2, child.id);
    const deeper = await call('reject', admin, { id: parent.id });
    expect(deeper.body.data.waitingChildren).toBe(2);
    expect(
      deeper.body.data.dependents.map((card: { id: string }) => card.id),
    ).toEqual([child.id, grandchild.id]);

    const done = await call('reject', admin, {
      id: parent.id,
      withChildren: true,
    });
    expect(done.status).toBe(200);
    expect((await stored(parent.id)).status).toBe('REJECTED');
    expect((await stored(child.id)).status).toBe('REJECTED');
  });
});
