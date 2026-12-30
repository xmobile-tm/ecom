import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks } from 'node-mocks-http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

const OVERVIEW = '@/pages/api/admin/overview/index.page';
const HIDDEN = '@/pages/api/admin/hidden-products/index.page';

describe('Admin Overview and Hidden products APIs (integration)', () => {
  let prisma: PrismaClient;
  const tokens = {} as Record<UserRole, string>;
  const userIds: string[] = [];
  const sessionIds: string[] = [];
  const orderIds: string[] = [];
  let categoryId: string;
  const products = {} as Record<
    'visible' | 'noPrice' | 'noImage' | 'soldOut' | 'deleted',
    string
  >;
  const stamp = Date.now();

  const call = async (
    route: string,
    token: string | null,
    {
      method = 'GET',
      query = {},
    }: { method?: 'GET' | 'POST'; query?: Record<string, string> } = {},
  ) => {
    const handler = (await import(route)).default;
    const { req, res } = createMocks({
      method,
      url: '/api/admin/test',
      query,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    const raw = res._getData() as string;
    return { status: res._getStatusCode(), body: raw ? JSON.parse(raw) : {} };
  };

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();

    for (const grade of ['FREE', 'ADMIN', 'SUPERUSER'] as const) {
      // eslint-disable-next-line no-await-in-loop
      const principal = await createStaffPrincipal(prisma, grade);
      tokens[grade] = principal.accessToken;
      userIds.push(principal.userId);
    }

    categoryId = (
      await prisma.category.create({
        data: { slug: `overview-${stamp}`, name: '{"en":"Overview"}' },
      })
    ).id;
    const makeProduct = async (key: keyof typeof products, extra: object) => {
      const product = await prisma.product.create({
        data: {
          slug: `overview-${key}-${stamp}`,
          name: `{"en":"${key}"}`,
          categoryId,
          imgUrls: ['/media/overview.webp'],
          cachedPrice: 100,
          ...extra,
        },
      });
      products[key] = product.id;
    };
    await makeProduct('visible', {});
    await makeProduct('noPrice', { cachedPrice: 0 });
    await makeProduct('noImage', { imgUrls: [] });
    await makeProduct('soldOut', { outOfStockAt: new Date() });
    await makeProduct('deleted', { imgUrls: [], deletedAt: new Date() });
  }, 180_000);

  afterAll(async () => {
    await prisma.userOrder.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.chatSession.deleteMany({ where: { id: { in: sessionIds } } });
    await prisma.product.deleteMany({ where: { categoryId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  describe.each([
    ['overview', OVERVIEW],
    ['hidden products', HIDDEN],
  ])('access to %s', (_name, route) => {
    it('is closed to signed-out visitors and customers', async () => {
      expect((await call(route, null)).status).toBe(401);
      const customer = await call(route, tokens.FREE);
      expect(customer.status).toBe(403);
      expect(customer.body).not.toHaveProperty('data');
    });

    it('is open to ADMIN and SUPERUSER, for reading only', async () => {
      expect((await call(route, tokens.ADMIN)).status).toBe(200);
      expect((await call(route, tokens.SUPERUSER)).status).toBe(200);
      expect((await call(route, tokens.ADMIN, { method: 'POST' })).status).toBe(
        405,
      );
    });
  });

  it('groups hidden products and leaves out visible and deleted ones', async () => {
    const { body } = await call(HIDDEN, tokens.ADMIN);
    const groups = body.data as {
      reason: string;
      count: number;
      items: { id: string }[];
    }[];
    expect(groups.map((g) => g.reason)).toEqual([
      'noPrice',
      'noImage',
      'outOfStock',
    ]);
    const mine = Object.values(products);
    const idsOf = (reason: string) =>
      groups
        .find((g) => g.reason === reason)!
        .items.map((i) => i.id)
        .filter((id) => mine.includes(id));
    expect(idsOf('noPrice')).toEqual([products.noPrice]);
    expect(idsOf('noImage')).toEqual([products.noImage]);
    expect(idsOf('outOfStock')).toEqual([products.soldOut]);
    groups.forEach((g) => expect(g.count).toBe(g.items.length));
  });

  it('counts waiting chats and unfinished orders', async () => {
    const before = (await call(OVERVIEW, tokens.ADMIN)).body.data;
    const customerId = userIds[0];
    const adminId = userIds[1];

    const makeChat = async (senderId: string, senderRole: UserRole) => {
      const session = await prisma.chatSession.create({
        data: {
          status: 'ACTIVE',
          users: { connect: { id: customerId } },
          messages: { create: { senderId, senderRole, content: 'Hello' } },
        },
      });
      sessionIds.push(session.id);
      return session.id;
    };
    const waiting = await makeChat(customerId, 'FREE');
    const answered = await makeChat(adminId, 'ADMIN');

    for (const status of ['PENDING', 'COMPLETED'] as const) {
      // eslint-disable-next-line no-await-in-loop
      const order = await prisma.userOrder.create({
        data: {
          orderNumber: `OV-${status}-${stamp}`,
          status,
          totalPrice: '100',
          deliveryAddress: 'Test street',
          deliveryPhone: '+99361000000',
        },
      });
      orderIds.push(order.id);
    }

    const { body } = await call(OVERVIEW, tokens.ADMIN, {
      query: { limit: '10' },
    });
    const { chats, orders } = body.data;
    expect(chats.total).toBe(before.chats.total + 1);
    const chatIds = chats.items.map((c: { sessionId: string }) => c.sessionId);
    expect(chatIds).toContain(waiting);
    expect(chatIds).not.toContain(answered);

    expect(orders.countsByStatus.PENDING).toBe(
      before.orders.countsByStatus.PENDING + 1,
    );
    expect(orders.today).toBe(before.orders.today + 2);
  });

  it('lists the longest waiting unfinished orders, oldest first', async () => {
    // Dated far back, so they are the oldest whatever else is in the database.
    const make = async (year: number, status: 'PENDING' | 'COMPLETED') => {
      const order = await prisma.userOrder.create({
        data: {
          orderNumber: `OV-${year}-${stamp}`,
          status,
          createdAt: new Date(Date.UTC(year, 0, 1)),
          totalPrice: '100',
          deliveryAddress: 'Somewhere 1',
          deliveryPhone: '+99361000000',
        },
      });
      orderIds.push(order.id);
      return order.id;
    };
    const newer = await make(2003, 'PENDING');
    const oldest = await make(2001, 'PENDING');
    await make(2000, 'COMPLETED');
    const middle = await make(2002, 'PENDING');

    const { body } = await call(OVERVIEW, tokens.ADMIN, {
      query: { limit: '2' },
    });
    const ids = body.data.orders.oldest.map((o: { id: string }) => o.id);
    expect(ids).toEqual([oldest, middle]);
    expect(ids).not.toContain(newer);
  });

  it('leaves out a chat marked as answered and lists it again after a newer customer message', async () => {
    const customerId = userIds[0];
    const session = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: { connect: { id: customerId } },
      },
    });
    sessionIds.push(session.id);

    const firstMsg = await prisma.chatMessage.create({
      data: {
        sessionId: session.id,
        senderId: customerId,
        senderRole: 'FREE',
        content: 'Thanks',
        createdAt: new Date(Date.now() - 60_000),
      },
    });

    const beforeMark = await call(OVERVIEW, tokens.ADMIN, {
      query: { limit: '10' },
    });
    const idsBefore = beforeMark.body.data.chats.items.map(
      (c: { sessionId: string }) => c.sessionId,
    );
    expect(idsBefore).toContain(session.id);

    await prisma.chatMessage.update({
      where: { id: firstMsg.id },
      data: { isRead: true },
    });

    const afterMark = await call(OVERVIEW, tokens.ADMIN, {
      query: { limit: '10' },
    });
    const idsAfterMark = afterMark.body.data.chats.items.map(
      (c: { sessionId: string }) => c.sessionId,
    );
    expect(idsAfterMark).not.toContain(session.id);

    await prisma.chatMessage.create({
      data: {
        sessionId: session.id,
        senderId: customerId,
        senderRole: 'FREE',
        content: 'One more question',
        createdAt: new Date(),
      },
    });

    const afterFollowUp = await call(OVERVIEW, tokens.ADMIN, {
      query: { limit: '10' },
    });
    const idsAfterFollowUp = afterFollowUp.body.data.chats.items.map(
      (c: { sessionId: string }) => c.sessionId,
    );
    expect(idsAfterFollowUp).toContain(session.id);
  });

  it('rejects a list size outside its limits', async () => {
    const tooBig = await call(OVERVIEW, tokens.ADMIN, {
      query: { limit: '11' },
    });
    expect(tooBig.status).toBe(400);
  });
});
