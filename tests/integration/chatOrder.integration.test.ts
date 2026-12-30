import { PrismaClient, UserOrderStatus, UserRole } from '@prisma/client';
import type { NextApiRequest, NextApiResponse } from 'next';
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

import { orderUpdateTempId } from '@/lib/orderUpdateMessage';
import { STAFF_GROUP_SESSION_ID } from '@/lib/staffGroupChat';
import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { signupTestUser } from './shared/signup-test-user';
import { createStaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitFor<T>(
  check: () => Promise<T | null | undefined | false>,
  timeoutMs = 2_000,
  intervalMs = 25,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  const poll = async (): Promise<T> => {
    const result = await check();
    if (result) {
      return result;
    }
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for condition');
    }
    await delay(intervalMs);
    return poll();
  };
  return poll();
}

describe('Chat order integration', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl } },
    });
    await prisma.$connect();
  }, 180_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('staff GET excludes closed sessions, keeps staff group, supports ?id= and paginates ?status=CLOSED across 2 pages', async () => {
    const admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    const customer = await signupTestUser('chat-ord-list');
    const handler = (await import('@/pages/api/chat/session.page')).default;

    const openSession = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: { connect: { id: customer.userId } },
      },
    });

    const baseTime = Date.now() + 60_000;
    const closedSessions = await Promise.all(
      Array.from({ length: 32 }, (_, idx) =>
        prisma.chatSession.create({
          data: {
            status: 'CLOSED',
            updatedAt: new Date(baseTime + idx * 1_000),
            users: { connect: { id: customer.userId } },
          },
        }),
      ),
    );
    const closedIds = closedSessions.map((s) => s.id);

    try {
      // Default GET excludes closed and includes open + staff group
      const defaultRes = createMocks({
        method: 'GET',
        url: '/api/chat/session',
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        defaultRes.req as unknown as NextApiRequest,
        defaultRes.res as unknown as NextApiResponse,
      );
      expect(defaultRes.res._getStatusCode()).toBe(200);
      const defaultList = JSON.parse(defaultRes.res._getData() as string)
        .data as Array<{ id: string; status: string }>;
      const defaultIds = defaultList.map((s) => s.id);
      expect(defaultIds).toContain(openSession.id);
      expect(defaultIds).toContain(STAFF_GROUP_SESSION_ID);
      expect(defaultList.some((s) => s.status === 'CLOSED')).toBe(false);

      // ?id=<closedId> returns that single session regardless of status
      const byIdRes = createMocks({
        method: 'GET',
        url: `/api/chat/session?id=${closedIds[0]}`,
        query: { id: closedIds[0] },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        byIdRes.req as unknown as NextApiRequest,
        byIdRes.res as unknown as NextApiResponse,
      );
      expect(byIdRes.res._getStatusCode()).toBe(200);
      const byIdData = JSON.parse(byIdRes.res._getData() as string).data;
      expect(byIdData).toHaveLength(1);
      expect(byIdData[0].id).toBe(closedIds[0]);

      // Missing ?id= returns []
      const missingIdRes = createMocks({
        method: 'GET',
        url: '/api/chat/session?id=00000000-0000-4000-8000-000000000000',
        query: { id: '00000000-0000-4000-8000-000000000000' },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        missingIdRes.req as unknown as NextApiRequest,
        missingIdRes.res as unknown as NextApiResponse,
      );
      expect(missingIdRes.res._getStatusCode()).toBe(200);
      expect(JSON.parse(missingIdRes.res._getData() as string).data).toEqual(
        [],
      );

      // Page 1 of CLOSED returns 30 sessions and a nextCursor
      const page1Res = createMocks({
        method: 'GET',
        url: '/api/chat/session?status=CLOSED',
        query: { status: 'CLOSED' },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        page1Res.req as unknown as NextApiRequest,
        page1Res.res as unknown as NextApiResponse,
      );
      expect(page1Res.res._getStatusCode()).toBe(200);
      const page1 = JSON.parse(page1Res.res._getData() as string).data as {
        sessions: Array<{ id: string }>;
        nextCursor: string | null;
      };
      expect(page1.sessions).toHaveLength(30);
      expect(page1.nextCursor).toBe(page1.sessions[29].id);

      // Page 2 with cursor returns the remaining 2 created sessions with no overlap
      const page2Res = createMocks({
        method: 'GET',
        url: `/api/chat/session?status=CLOSED&cursor=${page1.nextCursor}`,
        query: { status: 'CLOSED', cursor: page1.nextCursor as string },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        page2Res.req as unknown as NextApiRequest,
        page2Res.res as unknown as NextApiResponse,
      );
      expect(page2Res.res._getStatusCode()).toBe(200);
      const page2 = JSON.parse(page2Res.res._getData() as string).data as {
        sessions: Array<{ id: string }>;
        nextCursor: string | null;
      };
      const page1Ids = new Set(page1.sessions.map((s) => s.id));
      const page2Ids = new Set(page2.sessions.map((s) => s.id));
      page2.sessions.forEach((s) => {
        expect(page1Ids.has(s.id)).toBe(false);
      });
      closedIds.forEach((id) => {
        expect(page1Ids.has(id) || page2Ids.has(id)).toBe(true);
      });

      // Unknown cursor returns empty page without crashing
      const badCursorRes = createMocks({
        method: 'GET',
        url: '/api/chat/session?status=CLOSED&cursor=unknown-cursor-id',
        query: { status: 'CLOSED', cursor: 'unknown-cursor-id' },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        badCursorRes.req as unknown as NextApiRequest,
        badCursorRes.res as unknown as NextApiResponse,
      );
      expect(badCursorRes.res._getStatusCode()).toBe(200);
      expect(JSON.parse(badCursorRes.res._getData() as string).data).toEqual({
        sessions: [],
        nextCursor: null,
      });
    } finally {
      await prisma.chatSession.deleteMany({
        where: { id: { in: [openSession.id, ...closedIds] } },
      });
      await prisma.user.delete({ where: { id: admin.userId } });
    }
  });

  it('staff GET ?q= searches by name, phone digits, and message text with match, excluding staff group and order updates', async () => {
    const admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    const ts = Date.now();
    const customerName = await signupTestUser(`chat-q-name-${ts}`);
    const customerPhone = await signupTestUser(`chat-q-phone-${ts}`);
    const customerMsg = await signupTestUser(`chat-q-msg-${ts}`);
    const handler = (await import('@/pages/api/chat/session.page')).default;

    const uniqueName = `SelbiSearch${ts}`;
    const uniquePhoneDigits = `65${String(ts).slice(-6)}`;
    const uniqueMsgToken = `chargerCable${ts}`;

    await prisma.user.update({
      where: { id: customerName.userId },
      data: { name: uniqueName },
    });
    await prisma.user.update({
      where: { id: customerPhone.userId },
      data: { phoneNumber: `+993${uniquePhoneDigits}` },
    });

    const sessionName = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: { connect: { id: customerName.userId } },
      },
    });
    const sessionPhone = await prisma.chatSession.create({
      data: {
        status: 'CLOSED',
        users: { connect: { id: customerPhone.userId } },
      },
    });
    const sessionMsg = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: { connect: { id: customerMsg.userId } },
      },
    });

    await prisma.chatSession.upsert({
      where: { id: STAFF_GROUP_SESSION_ID },
      create: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
      update: {},
    });

    const olderMatchAt = new Date(Date.now() - 5_000);
    const newerMatchAt = new Date(Date.now() - 1_000);
    await prisma.chatMessage.create({
      data: {
        sessionId: sessionMsg.id,
        senderId: customerMsg.userId,
        senderRole: UserRole.FREE,
        content: `First mention of ${uniqueMsgToken}`,
        createdAt: olderMatchAt,
      },
    });
    await prisma.chatMessage.create({
      data: {
        sessionId: sessionMsg.id,
        senderId: customerMsg.userId,
        senderRole: UserRole.FREE,
        content: `Newest mention of ${uniqueMsgToken}`,
        createdAt: newerMatchAt,
      },
    });
    await prisma.chatMessage.create({
      data: {
        sessionId: STAFF_GROUP_SESSION_ID,
        senderId: admin.userId,
        senderRole: UserRole.ADMIN,
        content: `Internal group mention of ${uniqueMsgToken}`,
      },
    });

    try {
      // Short q (< 2 chars) returns empty
      const shortRes = createMocks({
        method: 'GET',
        url: '/api/chat/session?q=a',
        query: { q: 'a' },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        shortRes.req as unknown as NextApiRequest,
        shortRes.res as unknown as NextApiResponse,
      );
      expect(shortRes.res._getStatusCode()).toBe(200);
      expect(JSON.parse(shortRes.res._getData() as string).data).toEqual({
        sessions: [],
      });

      // Over-long q (> 100 chars) returns 400
      const longQ = 'z'.repeat(101);
      const longRes = createMocks({
        method: 'GET',
        url: `/api/chat/session?q=${longQ}`,
        query: { q: longQ },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        longRes.req as unknown as NextApiRequest,
        longRes.res as unknown as NextApiResponse,
      );
      expect(longRes.res._getStatusCode()).toBe(400);

      // Search by name (case-insensitive)
      const byNameRes = createMocks({
        method: 'GET',
        url: `/api/chat/session?q=${uniqueName.toLowerCase()}`,
        query: { q: uniqueName.toLowerCase() },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        byNameRes.req as unknown as NextApiRequest,
        byNameRes.res as unknown as NextApiResponse,
      );
      expect(byNameRes.res._getStatusCode()).toBe(200);
      const byNameSessions = JSON.parse(byNameRes.res._getData() as string).data
        .sessions;
      expect(byNameSessions).toHaveLength(1);
      expect(byNameSessions[0].id).toBe(sessionName.id);
      expect(byNameSessions[0].match).toBeUndefined();

      // Search by formatted phone digits matches closed session too
      const formattedPhone = `+993 ${uniquePhoneDigits.slice(0, 2)}-${uniquePhoneDigits.slice(2)}`;
      const byPhoneRes = createMocks({
        method: 'GET',
        url: `/api/chat/session?q=${encodeURIComponent(formattedPhone)}`,
        query: { q: formattedPhone },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        byPhoneRes.req as unknown as NextApiRequest,
        byPhoneRes.res as unknown as NextApiResponse,
      );
      expect(byPhoneRes.res._getStatusCode()).toBe(200);
      const byPhoneSessions = JSON.parse(byPhoneRes.res._getData() as string)
        .data.sessions;
      expect(byPhoneSessions).toHaveLength(1);
      expect(byPhoneSessions[0].id).toBe(sessionPhone.id);

      // Search by message text returns newest matching message in `match` and excludes staff group
      const byMsgRes = createMocks({
        method: 'GET',
        url: `/api/chat/session?q=${uniqueMsgToken.toUpperCase()}`,
        query: { q: uniqueMsgToken.toUpperCase() },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        byMsgRes.req as unknown as NextApiRequest,
        byMsgRes.res as unknown as NextApiResponse,
      );
      expect(byMsgRes.res._getStatusCode()).toBe(200);
      const byMsgSessions = JSON.parse(byMsgRes.res._getData() as string).data
        .sessions;
      expect(byMsgSessions).toHaveLength(1);
      expect(byMsgSessions[0].id).toBe(sessionMsg.id);
      expect(byMsgSessions[0].match).toBe(
        `Newest mention of ${uniqueMsgToken}`,
      );
    } finally {
      await prisma.chatMessage.deleteMany({
        where: {
          sessionId: STAFF_GROUP_SESSION_ID,
          content: { contains: uniqueMsgToken },
        },
      });
      await prisma.chatSession.deleteMany({
        where: {
          id: { in: [sessionName.id, sessionPhone.id, sessionMsg.id] },
        },
      });
      await prisma.user.delete({ where: { id: admin.userId } });
    }
  });

  it('order update as newest message leaves customer question as messages[0] and in getChatsNeedingAttention', async () => {
    const admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    const customer = await signupTestUser('chat-ord-preview');
    const handler = (await import('@/pages/api/chat/session.page')).default;
    const { getChatsNeedingAttention } = await import(
      '@/pages/api/admin/overview/services/overviewService'
    );

    const session = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: { connect: { id: customer.userId } },
      },
    });

    const questionTime = new Date(Date.now() - 2_000);
    const updateTime = new Date(Date.now() - 1_000);

    const customerMsg = await prisma.chatMessage.create({
      data: {
        sessionId: session.id,
        senderId: customer.userId,
        senderRole: UserRole.FREE,
        content: 'Where is my phone?',
        isRead: false,
        createdAt: questionTime,
      },
    });

    await prisma.chatMessage.create({
      data: {
        sessionId: session.id,
        senderId: admin.userId,
        senderRole: UserRole.ADMIN,
        content: 'Статус заказа: В пути',
        tempId: orderUpdateTempId('ON_THE_WAY', `preview-${Date.now()}`),
        createdAt: updateTime,
      },
    });

    try {
      const listRes = createMocks({
        method: 'GET',
        url: `/api/chat/session?id=${session.id}`,
        query: { id: session.id },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        listRes.req as unknown as NextApiRequest,
        listRes.res as unknown as NextApiResponse,
      );
      expect(listRes.res._getStatusCode()).toBe(200);
      const data = JSON.parse(listRes.res._getData() as string).data;
      expect(data).toHaveLength(1);
      expect(data[0].messages).toHaveLength(1);
      expect(data[0].messages[0].id).toBe(customerMsg.id);
      expect(data[0].messages[0].content).toBe('Where is my phone?');

      const attention = await getChatsNeedingAttention(100);
      const found = attention.items.find((i) => i.sessionId === session.id);
      expect(found).toBeTruthy();
      expect(found?.preview).toBe('Where is my phone?');
    } finally {
      await prisma.chatSession.delete({ where: { id: session.id } });
      await prisma.user.delete({ where: { id: admin.userId } });
    }
  });

  it('POST /api/chat/session handles staff create/reuse, guest 409, missing 404, FREE with orderId, and parallel staff POSTs', async () => {
    const admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    const customerA = await signupTestUser('chat-post-a');
    const customerB = await signupTestUser('chat-post-b');
    const freeCustomer = await signupTestUser('chat-post-free');
    const handler = (await import('@/pages/api/chat/session.page')).default;

    const ts = Date.now();
    const orderA = await prisma.userOrder.create({
      data: {
        orderNumber: `CP-A-${ts}`,
        status: UserOrderStatus.PENDING,
        totalPrice: '150.00',
        userId: customerA.userId,
        deliveryAddress: 'Ashgabat 1',
        deliveryPhone: '+99361001111',
        items: {
          create: [{ productName: 'Item A', productPrice: '150.00' }],
        },
      },
    });
    const orderB = await prisma.userOrder.create({
      data: {
        orderNumber: `CP-B-${ts}`,
        status: UserOrderStatus.IN_PROGRESS,
        totalPrice: '250.00',
        userId: customerB.userId,
        deliveryAddress: 'Ashgabat 2',
        deliveryPhone: '+99361002222',
        items: {
          create: [{ productName: 'Item B', productPrice: '250.00' }],
        },
      },
    });
    const guestOrder = await prisma.userOrder.create({
      data: {
        orderNumber: `CP-G-${ts}`,
        status: UserOrderStatus.PENDING,
        totalPrice: '90.00',
        userId: null,
        guestSessionId: `guest-${ts}`,
        deliveryAddress: 'Ashgabat 3',
        deliveryPhone: '+99361003333',
        items: {
          create: [{ productName: 'Guest Item', productPrice: '90.00' }],
        },
      },
    });

    const createdSessionIds: string[] = [];

    try {
      // Missing order -> 404
      const missingRes = createMocks({
        method: 'POST',
        url: '/api/chat/session',
        headers: { authorization: `Bearer ${admin.accessToken}` },
        body: { orderId: '00000000-0000-4000-8000-000000000000' },
      });
      await handler(
        missingRes.req as unknown as NextApiRequest,
        missingRes.res as unknown as NextApiResponse,
      );
      expect(missingRes.res._getStatusCode()).toBe(404);

      // Guest order -> 409
      const guestRes = createMocks({
        method: 'POST',
        url: '/api/chat/session',
        headers: { authorization: `Bearer ${admin.accessToken}` },
        body: { orderId: guestOrder.id },
      });
      await handler(
        guestRes.req as unknown as NextApiRequest,
        guestRes.res as unknown as NextApiResponse,
      );
      expect(guestRes.res._getStatusCode()).toBe(409);

      // Staff creates new chat -> 201
      const createRes = createMocks({
        method: 'POST',
        url: '/api/chat/session',
        headers: { authorization: `Bearer ${admin.accessToken}` },
        body: { orderId: orderA.id },
      });
      await handler(
        createRes.req as unknown as NextApiRequest,
        createRes.res as unknown as NextApiResponse,
      );
      expect(createRes.res._getStatusCode()).toBe(201);
      const createData = JSON.parse(createRes.res._getData() as string).data;
      expect(createData.session.status).toBe('ACTIVE');
      expect(createData.order.id).toBe(orderA.id);
      expect(createData.order.orderNumber).toBe(orderA.orderNumber);
      createdSessionIds.push(createData.session.id);

      // Staff reuses existing open chat -> 200 with same session id
      const reuseRes = createMocks({
        method: 'POST',
        url: '/api/chat/session',
        headers: { authorization: `Bearer ${admin.accessToken}` },
        body: { orderId: orderA.id },
      });
      await handler(
        reuseRes.req as unknown as NextApiRequest,
        reuseRes.res as unknown as NextApiResponse,
      );
      expect(reuseRes.res._getStatusCode()).toBe(200);
      const reuseData = JSON.parse(reuseRes.res._getData() as string).data;
      expect(reuseData.session.id).toBe(createData.session.id);

      // FREE user with orderId keeps customer behaviour (ignores orderId, returns session directly)
      const freeRes = createMocks({
        method: 'POST',
        url: '/api/chat/session',
        headers: { authorization: `Bearer ${freeCustomer.accessToken}` },
        body: { orderId: orderA.id },
      });
      await handler(
        freeRes.req as unknown as NextApiRequest,
        freeRes.res as unknown as NextApiResponse,
      );
      expect(freeRes.res._getStatusCode()).toBe(201);
      const freeData = JSON.parse(freeRes.res._getData() as string).data;
      expect(freeData.id).toBeTruthy();
      expect(freeData.order).toBeUndefined();
      createdSessionIds.push(freeData.id);

      // Two parallel staff POSTs for customerB create exactly one chat
      const p1 = createMocks({
        method: 'POST',
        url: '/api/chat/session',
        headers: { authorization: `Bearer ${admin.accessToken}` },
        body: { orderId: orderB.id },
      });
      const p2 = createMocks({
        method: 'POST',
        url: '/api/chat/session',
        headers: { authorization: `Bearer ${admin.accessToken}` },
        body: { orderId: orderB.id },
      });
      await Promise.all([
        handler(
          p1.req as unknown as NextApiRequest,
          p1.res as unknown as NextApiResponse,
        ),
        handler(
          p2.req as unknown as NextApiRequest,
          p2.res as unknown as NextApiResponse,
        ),
      ]);
      const statuses = [p1.res._getStatusCode(), p2.res._getStatusCode()].sort(
        (a, b) => a - b,
      );
      expect(statuses).toEqual([200, 201]);
      const d1 = JSON.parse(p1.res._getData() as string).data;
      const d2 = JSON.parse(p2.res._getData() as string).data;
      expect(d1.session.id).toBe(d2.session.id);
      createdSessionIds.push(d1.session.id);

      const bSessionsCount = await prisma.chatSession.count({
        where: {
          id: { not: STAFF_GROUP_SESSION_ID },
          users: { some: { id: customerB.userId } },
        },
      });
      expect(bSessionsCount).toBe(1);
    } finally {
      await prisma.chatSession.deleteMany({
        where: { id: { in: createdSessionIds } },
      });
      await prisma.userOrder.deleteMany({
        where: { id: { in: [orderA.id, orderB.id, guestOrder.id] } },
      });
      await prisma.user.delete({ where: { id: admin.userId } });
    }
  });

  it('updateOrderStatus writes one order update to an open chat without bumping updatedAt, none when no open chat or unchanged status', async () => {
    const admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    const customerWithChat = await signupTestUser('chat-upd-with');
    const customerNoChat = await signupTestUser('chat-upd-none');
    const { updateOrderStatus } = await import(
      '@/pages/api/order/services/orderService'
    );

    const initialUpdatedAt = new Date('2025-01-15T12:00:00.000Z');
    const openSession = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        updatedAt: initialUpdatedAt,
        users: { connect: { id: customerWithChat.userId } },
      },
    });

    const ts = Date.now();
    const orderWithChat = await prisma.userOrder.create({
      data: {
        orderNumber: `UPD-OPEN-${ts}`,
        status: UserOrderStatus.PENDING,
        totalPrice: '300.00',
        userId: customerWithChat.userId,
        deliveryAddress: 'Ashgabat 1',
        deliveryPhone: '+99361004444',
      },
    });
    const orderNoChat = await prisma.userOrder.create({
      data: {
        orderNumber: `UPD-NONE-${ts}`,
        status: UserOrderStatus.PENDING,
        totalPrice: '400.00',
        userId: customerNoChat.userId,
        deliveryAddress: 'Ashgabat 2',
        deliveryPhone: '+99361005555',
      },
    });

    try {
      // Status change with open chat -> writes exactly one order update and does not bump updatedAt
      await updateOrderStatus(
        orderWithChat.id,
        UserOrderStatus.ON_THE_WAY,
        undefined,
        undefined,
        admin.userId,
      );

      const messages = await waitFor(async () => {
        const rows = await prisma.chatMessage.findMany({
          where: { sessionId: openSession.id, orderId: orderWithChat.id },
        });
        return rows.length > 0 ? rows : null;
      });

      expect(messages).toHaveLength(1);
      expect(messages[0].senderId).toBe(admin.userId);
      expect(messages[0].senderRole).toBe(UserRole.ADMIN);
      expect(messages[0].content).toBe('Статус заказа: В пути');
      expect(messages[0].tempId).toMatch(/^order-update:ON_THE_WAY:/);

      const refreshedSession = await prisma.chatSession.findUnique({
        where: { id: openSession.id },
      });
      expect(refreshedSession?.updatedAt.getTime()).toBe(
        initialUpdatedAt.getTime(),
      );

      // Unchanged status -> writes no additional update
      await updateOrderStatus(
        orderWithChat.id,
        UserOrderStatus.ON_THE_WAY,
        undefined,
        undefined,
        admin.userId,
      );
      await delay(150);
      const afterSameStatus = await prisma.chatMessage.findMany({
        where: { sessionId: openSession.id, orderId: orderWithChat.id },
      });
      expect(afterSameStatus).toHaveLength(1);

      // Status change when customer has no open chat -> creates no chat and no message
      await updateOrderStatus(
        orderNoChat.id,
        UserOrderStatus.IN_PROGRESS,
        undefined,
        undefined,
        admin.userId,
      );
      await delay(150);
      const noChatSessions = await prisma.chatSession.count({
        where: {
          id: { not: STAFF_GROUP_SESSION_ID },
          users: { some: { id: customerNoChat.userId } },
        },
      });
      expect(noChatSessions).toBe(0);
      const noChatMessages = await prisma.chatMessage.count({
        where: { orderId: orderNoChat.id },
      });
      expect(noChatMessages).toBe(0);
    } finally {
      await prisma.chatSession.delete({ where: { id: openSession.id } });
      await prisma.userOrder.deleteMany({
        where: { id: { in: [orderWithChat.id, orderNoChat.id] } },
      });
      await prisma.user.delete({ where: { id: admin.userId } });
    }
  });
});
