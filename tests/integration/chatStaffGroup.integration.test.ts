import { PrismaClient, UserOrderStatus, UserRole } from '@prisma/client';
import type { NextApiRequest, NextApiResponse } from 'next';
import net from 'node:net';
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
import { WebSocket } from 'ws';

import { STAFF_GROUP_SESSION_ID } from '@/lib/staffGroupChat';
import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { signupTestUser } from './shared/signup-test-user';
import { createStaffPrincipal, StaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

interface WsTestClient {
  ws: WebSocket;
  nextMatching: (
    predicate: (msg: Record<string, any>) => boolean,
    timeoutMs?: number,
  ) => Promise<Record<string, any>>;
  sendJson: (payload: Record<string, any>) => void;
  close: () => Promise<void>;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to get free port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function createWsClient(url: string): Promise<WsTestClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const buffer: Array<Record<string, any>> = [];
    const waiters: Array<{
      predicate: (msg: Record<string, any>) => boolean;
      resolve: (msg: Record<string, any>) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }> = [];

    ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString()) as Record<string, any>;
      const idx = waiters.findIndex((w) => w.predicate(parsed));
      if (idx !== -1) {
        const [waiter] = waiters.splice(idx, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(parsed);
      } else {
        buffer.push(parsed);
      }
    });

    const onInitError = (err: Error) => {
      reject(err);
    };
    ws.once('error', onInitError);

    ws.once('open', () => {
      ws.off('error', onInitError);

      const nextMatching = (
        predicate: (msg: Record<string, any>) => boolean,
        timeoutMs = 10_000,
      ): Promise<Record<string, any>> => {
        const bufferedIdx = buffer.findIndex(predicate);
        if (bufferedIdx !== -1) {
          const [match] = buffer.splice(bufferedIdx, 1);
          return Promise.resolve(match);
        }
        return new Promise((res, rej) => {
          const timer = setTimeout(() => {
            const wIdx = waiters.findIndex((w) => w.timer === timer);
            if (wIdx !== -1) waiters.splice(wIdx, 1);
            rej(
              new Error(
                `Timed out waiting for WS frame. Buffered: ${JSON.stringify(buffer)}`,
              ),
            );
          }, timeoutMs);
          waiters.push({ predicate, resolve: res, reject: rej, timer });
        });
      };

      const sendJson = (payload: Record<string, any>) => {
        ws.send(JSON.stringify(payload));
      };

      const close = () =>
        new Promise<void>((res) => {
          waiters.forEach((w) => clearTimeout(w.timer));
          waiters.length = 0;
          if (
            ws.readyState === WebSocket.CLOSED ||
            ws.readyState === WebSocket.CLOSING
          ) {
            res();
            return;
          }
          ws.once('close', () => res());
          ws.close();
        });

      resolve({ ws, nextMatching, sendJson, close });
    });
  });
}

async function connectWsWithRetry(
  url: string,
  attempts = 20,
): Promise<WsTestClient> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await createWsClient(url);
    } catch (err) {
      lastErr = err;
      await new Promise((r) => {
        setTimeout(r, 50);
      });
    }
  }
  throw lastErr;
}

async function waitUntilReady(client: WsTestClient): Promise<void> {
  await client.nextMatching((m) => m.type === 'presence_state');
  for (let i = 0; i < 20; i += 1) {
    client.sendJson({ type: 'ping' });
    try {
      await client.nextMatching((m) => m.type === 'pong', 250);
      return;
    } catch {
      // Server may still be finishing connect-time DB queries.
    }
  }
  throw new Error('WS client did not receive pong');
}

async function createNamedStaff(
  prisma: PrismaClient,
  grade: UserRole,
  name: string,
): Promise<StaffPrincipal> {
  // createStaffPrincipal embeds Date.now() in email; wait briefly to avoid collisions.
  await new Promise((r) => {
    setTimeout(r, 5);
  });
  const principal = await createStaffPrincipal(prisma, grade);
  await prisma.user.update({
    where: { id: principal.userId },
    data: { name },
  });
  return principal;
}

describe('Staff group chat (integration)', () => {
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

  it('GET /api/chat/session creates staff group once for staff, adds senderName on last message, and hides it from customers', async () => {
    const admin = await createNamedStaff(
      prisma,
      UserRole.ADMIN,
      'Group Admin A',
    );
    const superuser = await createNamedStaff(
      prisma,
      UserRole.SUPERUSER,
      'Group Super B',
    );
    const customer = await signupTestUser('staff-group-sess-cust');

    await prisma.chatSession.deleteMany({
      where: { id: STAFF_GROUP_SESSION_ID },
    });

    try {
      const handler = (await import('@/pages/api/chat/session.page')).default;

      // First staff GET creates the group session with users: [] and messages: []
      const firstGet = createMocks({
        method: 'GET',
        url: '/api/chat/session',
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        firstGet.req as unknown as NextApiRequest,
        firstGet.res as unknown as NextApiResponse,
      );
      expect(firstGet.res._getStatusCode()).toBe(200);
      const firstData = JSON.parse(firstGet.res._getData() as string).data;
      const firstGroup = firstData.find(
        (s: Record<string, any>) => s.id === STAFF_GROUP_SESSION_ID,
      );
      expect(firstGroup).toBeTruthy();
      expect(firstGroup.status).toBe('ACTIVE');
      expect(firstGroup.users).toEqual([]);
      expect(firstGroup.messages).toEqual([]);

      // Second staff GET returns it without duplicating rows
      const secondGet = createMocks({
        method: 'GET',
        url: '/api/chat/session',
        headers: { authorization: `Bearer ${superuser.accessToken}` },
      });
      await handler(
        secondGet.req as unknown as NextApiRequest,
        secondGet.res as unknown as NextApiResponse,
      );
      expect(secondGet.res._getStatusCode()).toBe(200);
      const secondData = JSON.parse(secondGet.res._getData() as string).data;
      expect(
        secondData.filter(
          (s: Record<string, any>) => s.id === STAFF_GROUP_SESSION_ID,
        ),
      ).toHaveLength(1);

      const dbCount = await prisma.chatSession.count({
        where: { id: STAFF_GROUP_SESSION_ID },
      });
      expect(dbCount).toBe(1);

      // Last message on group includes senderName (even if sender is later demoted)
      await prisma.chatMessage.create({
        data: {
          sessionId: STAFF_GROUP_SESSION_ID,
          senderId: admin.userId,
          senderRole: UserRole.ADMIN,
          content: 'Shift handover note',
        },
      });
      await prisma.user.update({
        where: { id: admin.userId },
        data: { grade: UserRole.FREE },
      });

      const afterMsgGet = createMocks({
        method: 'GET',
        url: '/api/chat/session',
        headers: { authorization: `Bearer ${superuser.accessToken}` },
      });
      await handler(
        afterMsgGet.req as unknown as NextApiRequest,
        afterMsgGet.res as unknown as NextApiResponse,
      );
      expect(afterMsgGet.res._getStatusCode()).toBe(200);
      const afterMsgData = JSON.parse(
        afterMsgGet.res._getData() as string,
      ).data;
      const groupWithLastMsg = afterMsgData.find(
        (s: Record<string, any>) => s.id === STAFF_GROUP_SESSION_ID,
      );
      expect(groupWithLastMsg.messages).toHaveLength(1);
      expect(groupWithLastMsg.messages[0].senderName).toBe('Group Admin A');

      // Customer GET never returns the staff group
      const custGet = createMocks({
        method: 'GET',
        url: '/api/chat/session',
        headers: { authorization: `Bearer ${customer.accessToken}` },
      });
      await handler(
        custGet.req as unknown as NextApiRequest,
        custGet.res as unknown as NextApiResponse,
      );
      expect(custGet.res._getStatusCode()).toBe(200);
      const custData = JSON.parse(custGet.res._getData() as string).data;
      expect(
        custData.some(
          (s: Record<string, any>) => s.id === STAFF_GROUP_SESSION_ID,
        ),
      ).toBe(false);
    } finally {
      await prisma.chatSession.deleteMany({
        where: { id: STAFF_GROUP_SESSION_ID },
      });
      await prisma.user.deleteMany({
        where: { id: { in: [admin.userId, superuser.userId] } },
      });
    }
  });

  it('PATCH and DELETE on staff group return 403 for everyone without modifying DB', async () => {
    const admin = await createNamedStaff(prisma, UserRole.ADMIN, 'Patch Admin');
    const superuser = await createNamedStaff(
      prisma,
      UserRole.SUPERUSER,
      'Delete Super',
    );
    const customer = await signupTestUser('staff-group-mut-cust');

    await prisma.chatSession.upsert({
      where: { id: STAFF_GROUP_SESSION_ID },
      create: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
      update: { status: 'ACTIVE' },
    });

    try {
      const handler = (await import('@/pages/api/chat/session.page')).default;

      const patchTokens = [
        admin.accessToken,
        superuser.accessToken,
        customer.accessToken,
      ];
      for (let i = 0; i < patchTokens.length; i += 1) {
        const resMock = createMocks({
          method: 'PATCH',
          url: '/api/chat/session',
          headers: { authorization: `Bearer ${patchTokens[i]}` },
          body: { sessionId: STAFF_GROUP_SESSION_ID, chatStatus: 'CLOSED' },
        });
        await handler(
          resMock.req as unknown as NextApiRequest,
          resMock.res as unknown as NextApiResponse,
        );
        expect(resMock.res._getStatusCode()).toBe(403);
      }

      const deleteTokens = [
        superuser.accessToken,
        admin.accessToken,
        customer.accessToken,
      ];
      for (let i = 0; i < deleteTokens.length; i += 1) {
        const resMock = createMocks({
          method: 'DELETE',
          url: '/api/chat/session',
          headers: { authorization: `Bearer ${deleteTokens[i]}` },
          body: { sessionId: STAFF_GROUP_SESSION_ID },
        });
        await handler(
          resMock.req as unknown as NextApiRequest,
          resMock.res as unknown as NextApiResponse,
        );
        expect(resMock.res._getStatusCode()).toBe(403);
      }

      const row = await prisma.chatSession.findUnique({
        where: { id: STAFF_GROUP_SESSION_ID },
      });
      expect(row?.status).toBe('ACTIVE');
    } finally {
      await prisma.chatSession.deleteMany({
        where: { id: STAFF_GROUP_SESSION_ID },
      });
      await prisma.user.deleteMany({
        where: { id: { in: [admin.userId, superuser.userId] } },
      });
    }
  });

  it('GET /api/chat/orders supports q search by orderNumber and customer name for staff group, blocks customers and validates q', async () => {
    const admin = await createNamedStaff(prisma, UserRole.ADMIN, 'Order Admin');
    const customerA = await signupTestUser('staff-group-ord-a');
    const customerB = await signupTestUser('staff-group-ord-b');

    await prisma.chatSession.upsert({
      where: { id: STAFF_GROUP_SESSION_ID },
      create: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
      update: { status: 'ACTIVE' },
    });

    const ts = Date.now();
    const orderA = await prisma.userOrder.create({
      data: {
        orderNumber: `SG-ALPHA-${ts}`,
        status: UserOrderStatus.PENDING,
        totalPrice: '250.00',
        userId: customerA.userId,
        userName: `MerjenUnique${ts}`,
        userEmail: `merjen-${ts}@test.local`,
        deliveryAddress: 'Ashgabat 1',
        deliveryPhone: '+99361001111',
        items: {
          create: [{ productName: 'Phone 1', productPrice: '250.00' }],
        },
      },
    });
    const orderB = await prisma.userOrder.create({
      data: {
        orderNumber: `SG-BETA-${ts}`,
        status: UserOrderStatus.IN_PROGRESS,
        totalPrice: '350.00',
        userId: customerB.userId,
        userName: '   ',
        userEmail: `blank-${ts}@test.local`,
        deliveryAddress: 'Ashgabat 2',
        deliveryPhone: '+99361002222',
        items: {
          create: [{ productName: 'Phone 2', productPrice: '350.00' }],
        },
      },
    });

    try {
      const handler = (await import('@/pages/api/chat/orders.page')).default;

      // Customer asking for staff-group orders gets 404
      const asCustomer = createMocks({
        method: 'GET',
        url: `/api/chat/orders?sessionId=${STAFF_GROUP_SESSION_ID}`,
        query: { sessionId: STAFF_GROUP_SESSION_ID },
        headers: { authorization: `Bearer ${customerA.accessToken}` },
      });
      await handler(
        asCustomer.req as unknown as NextApiRequest,
        asCustomer.res as unknown as NextApiResponse,
      );
      expect(asCustomer.res._getStatusCode()).toBe(404);

      // Over-long q -> 400
      const tooLong = createMocks({
        method: 'GET',
        url: `/api/chat/orders?sessionId=${STAFF_GROUP_SESSION_ID}&q=${'x'.repeat(101)}`,
        query: { sessionId: STAFF_GROUP_SESSION_ID, q: 'x'.repeat(101) },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        tooLong.req as unknown as NextApiRequest,
        tooLong.res as unknown as NextApiResponse,
      );
      expect(tooLong.res._getStatusCode()).toBe(400);

      // Search by orderNumber (case-insensitive)
      const byNumber = createMocks({
        method: 'GET',
        url: `/api/chat/orders?sessionId=${STAFF_GROUP_SESSION_ID}&q=sg-beta-${ts}`,
        query: {
          sessionId: STAFF_GROUP_SESSION_ID,
          q: `  sg-beta-${ts}  `,
        },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        byNumber.req as unknown as NextApiRequest,
        byNumber.res as unknown as NextApiResponse,
      );
      expect(byNumber.res._getStatusCode()).toBe(200);
      const byNumberData = JSON.parse(byNumber.res._getData() as string).data;
      expect(byNumberData).toHaveLength(1);
      expect(byNumberData[0].id).toBe(orderB.id);
      // Blank userName is omitted
      expect('customerName' in byNumberData[0]).toBe(false);

      // Search by customer name (case-insensitive)
      const byName = createMocks({
        method: 'GET',
        url: `/api/chat/orders?sessionId=${STAFF_GROUP_SESSION_ID}&q=merjenunique${ts}`,
        query: {
          sessionId: STAFF_GROUP_SESSION_ID,
          q: `merjenunique${ts}`,
        },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        byName.req as unknown as NextApiRequest,
        byName.res as unknown as NextApiResponse,
      );
      expect(byName.res._getStatusCode()).toBe(200);
      const byNameData = JSON.parse(byName.res._getData() as string).data;
      expect(byNameData).toHaveLength(1);
      expect(byNameData[0].id).toBe(orderA.id);
      expect(byNameData[0].customerName).toBe(`MerjenUnique${ts}`);
    } finally {
      await prisma.userOrder.deleteMany({
        where: { id: { in: [orderA.id, orderB.id] } },
      });
      await prisma.chatSession.deleteMany({
        where: { id: STAFF_GROUP_SESSION_ID },
      });
      await prisma.user.delete({ where: { id: admin.userId } });
    }
  });

  it('excludes staff group messages from customersAnswered and heatmap chats', async () => {
    const admin = await createNamedStaff(
      prisma,
      UserRole.ADMIN,
      'Activity Admin',
    );
    const customer = await signupTestUser('staff-group-activity-cust');

    await prisma.chatSession.upsert({
      where: { id: STAFF_GROUP_SESSION_ID },
      create: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
      update: { status: 'ACTIVE' },
    });
    const customerSession = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: { connect: { id: customer.userId } },
      },
    });

    try {
      const { getHeatmap, getStaffOverview } = await import(
        '@/lib/adminActivityQueries'
      );

      // Only group messages -> 0 customersAnswered, 0 heatmap chats
      await prisma.chatMessage.create({
        data: {
          sessionId: STAFF_GROUP_SESSION_ID,
          senderId: admin.userId,
          senderRole: UserRole.ADMIN,
          content: 'Internal staff chat message',
        },
      });

      const overviewAfterGroup = await getStaffOverview();
      const adminRow1 = overviewAfterGroup.find((r) => r.id === admin.userId);
      expect(adminRow1?.customersAnswered).toBe(0);

      const heatmapAfterGroup = await getHeatmap(admin.userId);
      const groupChatSum = heatmapAfterGroup.days.reduce(
        (sum, d) => sum + d.chats,
        0,
      );
      expect(groupChatSum).toBe(0);

      // Answering one customer session counts as 1 (group still excluded)
      await prisma.chatMessage.create({
        data: {
          sessionId: customerSession.id,
          senderId: admin.userId,
          senderRole: UserRole.ADMIN,
          content: 'Customer reply',
        },
      });

      const overviewAfterCustomer = await getStaffOverview();
      const adminRow2 = overviewAfterCustomer.find(
        (r) => r.id === admin.userId,
      );
      expect(adminRow2?.customersAnswered).toBe(1);

      const heatmapAfterCustomer = await getHeatmap(admin.userId);
      const custChatSum = heatmapAfterCustomer.days.reduce(
        (sum, d) => sum + d.chats,
        0,
      );
      expect(custChatSum).toBe(1);
    } finally {
      await prisma.chatSession.deleteMany({
        where: { id: { in: [STAFF_GROUP_SESSION_ID, customerSession.id] } },
      });
      await prisma.user.delete({ where: { id: admin.userId } });
    }
  });

  it('WebSocket enforces access, live demotion, notifications, order refs and relay blocking for staff group', async () => {
    const adminA = await createNamedStaff(prisma, UserRole.ADMIN, 'Alice');
    const adminB = await createNamedStaff(prisma, UserRole.SUPERUSER, 'Bob');
    const demotedAdmin = await createNamedStaff(
      prisma,
      UserRole.ADMIN,
      'Former Staff',
    );
    const customer = await signupTestUser('staff-group-ws-cust');
    const otherCustomer = await signupTestUser('staff-group-ws-other');

    await prisma.chatSession.upsert({
      where: { id: STAFF_GROUP_SESSION_ID },
      create: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
      update: { status: 'ACTIVE' },
    });

    const customerSession = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: { connect: { id: customer.userId } },
      },
    });

    const ts = Date.now();
    const otherOrder = await prisma.userOrder.create({
      data: {
        orderNumber: `WS-GRP-${ts}`,
        status: UserOrderStatus.IN_PROGRESS,
        totalPrice: '720.00',
        userId: otherCustomer.userId,
        userName: 'Dovlet Customer',
        deliveryAddress: 'Ashgabat 10',
        deliveryPhone: '+99361009999',
        items: {
          create: [{ productName: 'Ultra Phone', productPrice: '720.00' }],
        },
      },
    });

    let adminAWs: WsTestClient | undefined;
    let adminBWs: WsTestClient | undefined;
    let demotedWs: WsTestClient | undefined;
    let customerWs: WsTestClient | undefined;

    try {
      const port = await getFreePort();
      process.env.NEXT_PUBLIC_WEBSOCKET_PORT = String(port);
      await import('@/ws-server/index');

      adminAWs = await connectWsWithRetry(
        `ws://127.0.0.1:${port}?accessToken=${encodeURIComponent(adminA.accessToken)}`,
      );
      adminBWs = await connectWsWithRetry(
        `ws://127.0.0.1:${port}?accessToken=${encodeURIComponent(adminB.accessToken)}`,
      );
      demotedWs = await connectWsWithRetry(
        `ws://127.0.0.1:${port}?accessToken=${encodeURIComponent(demotedAdmin.accessToken)}`,
      );
      customerWs = await connectWsWithRetry(
        `ws://127.0.0.1:${port}?accessToken=${encodeURIComponent(customer.accessToken)}`,
      );

      await Promise.all([
        waitUntilReady(adminAWs),
        waitUntilReady(adminBWs),
        waitUntilReady(demotedWs),
        waitUntilReady(customerWs),
      ]);

      // 1. Customer cannot send to staff-group
      const custBadTempId = `sg-cust-send-${ts}`;
      customerWs.sendJson({
        type: 'message',
        tempId: custBadTempId,
        sessionId: STAFF_GROUP_SESSION_ID,
        senderId: customer.userId,
        senderRole: UserRole.FREE,
        content: 'Intruder message',
        timestamp: new Date().toISOString(),
      });
      const custBadAck = await customerWs.nextMatching(
        (m) => m.type === 'ack' && m.tempId === custBadTempId,
      );
      expect(custBadAck.success).toBe(false);
      expect(custBadAck.error).toBe('wrong_session');

      // 2. Customer cannot read staff-group history
      customerWs.sendJson({
        type: 'get_messages',
        sessionId: STAFF_GROUP_SESSION_ID,
      });
      customerWs.sendJson({ type: 'ping' });
      await customerWs.nextMatching((m) => m.type === 'pong');
      await expect(
        customerWs.nextMatching(
          (m) => m.type === 'history' && m.sessionId === STAFF_GROUP_SESSION_ID,
          250,
        ),
      ).rejects.toThrow(/Timed out/);

      // 3. Demoted admin sends a message BEFORE demotion so we can verify history names later
      const preDemoteTempId = `sg-predemote-${ts}`;
      demotedWs.sendJson({
        type: 'message',
        tempId: preDemoteTempId,
        sessionId: STAFF_GROUP_SESSION_ID,
        senderId: demotedAdmin.userId,
        senderRole: UserRole.ADMIN,
        content: 'Message before demotion',
        timestamp: new Date().toISOString(),
      });
      const preDemoteAck = await demotedWs.nextMatching(
        (m) => m.type === 'ack' && m.tempId === preDemoteTempId,
      );
      expect(preDemoteAck.success).toBe(true);
      const preDemoteMsgId = preDemoteAck.messageId as string;

      // Clear any notification from pre-demotion message before testing A -> B notifications
      await adminBWs.nextMatching(
        (m) =>
          m.type === 'notification' &&
          m.notification?.sessionId === STAFF_GROUP_SESSION_ID,
      );
      await prisma.inAppNotification.deleteMany({
        where: { sessionId: STAFF_GROUP_SESSION_ID },
      });

      // 4. Demote demotedAdmin in DB while their WS socket stays open
      await prisma.user.update({
        where: { id: demotedAdmin.userId },
        data: { grade: UserRole.FREE },
      });

      // 5. Admin A sends message referencing otherCustomer's order and quoting demotedAdmin's message
      const msgATempId = `sg-admin-a-${ts}`;
      adminAWs.sendJson({
        type: 'message',
        tempId: msgATempId,
        sessionId: STAFF_GROUP_SESSION_ID,
        senderId: adminA.userId,
        senderRole: UserRole.ADMIN,
        content: 'Please check this order',
        timestamp: new Date().toISOString(),
        orderId: otherOrder.id,
        replyToId: preDemoteMsgId,
      });

      const [ackA, msgToB, notifToB] = await Promise.all([
        adminAWs.nextMatching(
          (m) => m.type === 'ack' && m.tempId === msgATempId,
        ),
        adminBWs.nextMatching(
          (m) =>
            m.type === 'message' &&
            m.sessionId === STAFF_GROUP_SESSION_ID &&
            m.content === 'Please check this order',
        ),
        adminBWs.nextMatching(
          (m) =>
            m.type === 'notification' &&
            m.notification?.sessionId === STAFF_GROUP_SESSION_ID &&
            m.notification?.content === 'Please check this order',
        ),
      ]);

      expect(ackA.success).toBe(true);
      expect(ackA.order).toMatchObject({
        id: otherOrder.id,
        orderNumber: otherOrder.orderNumber,
        customerName: 'Dovlet Customer',
        productNames: ['Ultra Phone'],
      });
      expect(msgToB.senderName).toBe('Alice');
      expect(msgToB.order).toMatchObject({
        id: otherOrder.id,
        customerName: 'Dovlet Customer',
      });
      expect(msgToB.replyTo).toMatchObject({
        messageId: preDemoteMsgId,
        senderName: 'Former Staff',
      });
      expect(notifToB.notification.title).toBe('Alice · Чат админов');

      // Connected customer and connected demoted admin do NOT receive the message
      customerWs.sendJson({ type: 'ping' });
      demotedWs.sendJson({ type: 'ping' });
      await Promise.all([
        customerWs.nextMatching((m) => m.type === 'pong'),
        demotedWs.nextMatching((m) => m.type === 'pong'),
      ]);
      await Promise.all([
        expect(
          customerWs.nextMatching(
            (m) =>
              m.type === 'message' && m.sessionId === STAFF_GROUP_SESSION_ID,
            250,
          ),
        ).rejects.toThrow(/Timed out/),
        expect(
          demotedWs.nextMatching(
            (m) =>
              m.type === 'message' &&
              m.sessionId === STAFF_GROUP_SESSION_ID &&
              m.content === 'Please check this order',
            250,
          ),
        ).rejects.toThrow(/Timed out/),
      ]);

      // 6. Notifications: B has 1 unread, A has 0, demotedAdmin has 0, and B's stays unread
      const notifsAfterA = await prisma.inAppNotification.findMany({
        where: {
          sessionId: STAFF_GROUP_SESSION_ID,
          userId: { in: [adminA.userId, adminB.userId, demotedAdmin.userId] },
        },
      });
      const bNotifs = notifsAfterA.filter((n) => n.userId === adminB.userId);
      const aNotifs = notifsAfterA.filter((n) => n.userId === adminA.userId);
      const dNotifs = notifsAfterA.filter(
        (n) => n.userId === demotedAdmin.userId,
      );
      expect(bNotifs).toHaveLength(1);
      expect(bNotifs[0].isRead).toBe(false);
      expect(bNotifs[0].title).toBe('Alice · Чат админов');
      expect(aNotifs).toHaveLength(0);
      expect(dNotifs).toHaveLength(0);

      // Even after Admin B replies in the group, B's unread notification is NOT auto-resolved
      const msgBTempId = `sg-admin-b-${ts}`;
      adminBWs.sendJson({
        type: 'message',
        tempId: msgBTempId,
        sessionId: STAFF_GROUP_SESSION_ID,
        senderId: adminB.userId,
        senderRole: UserRole.SUPERUSER,
        content: 'On it',
        timestamp: new Date().toISOString(),
      });
      await Promise.all([
        adminBWs.nextMatching(
          (m) => m.type === 'ack' && m.tempId === msgBTempId,
        ),
        adminAWs.nextMatching(
          (m) =>
            m.type === 'notification' &&
            m.notification?.sessionId === STAFF_GROUP_SESSION_ID &&
            m.notification?.content === 'On it',
        ),
      ]);

      const bNotifStillUnread = await prisma.inAppNotification.findUnique({
        where: { id: bNotifs[0].id },
      });
      expect(bNotifStillUnread?.isRead).toBe(false);

      // 7. History resolves former staff names (both message sender and replyTo author) and order customerName
      adminBWs.sendJson({
        type: 'get_messages',
        sessionId: STAFF_GROUP_SESSION_ID,
      });
      const groupHistory = await adminBWs.nextMatching(
        (m) => m.type === 'history' && m.sessionId === STAFF_GROUP_SESSION_ID,
      );
      const formerMsg = groupHistory.messages.find(
        (m: Record<string, any>) => m.messageId === preDemoteMsgId,
      );
      const replyMsg = groupHistory.messages.find(
        (m: Record<string, any>) => m.messageId === ackA.messageId,
      );
      expect(formerMsg?.senderName).toBe('Former Staff');
      expect(replyMsg?.replyTo?.senderName).toBe('Former Staff');
      expect(replyMsg?.order?.customerName).toBe('Dovlet Customer');

      // 8. Session relay addressed to staff-group is ignored
      adminAWs.sendJson({
        type: 'session_update',
        sessionId: STAFF_GROUP_SESSION_ID,
        status: 'CLOSED',
      });
      adminBWs.sendJson({ type: 'ping' });
      await adminBWs.nextMatching((m) => m.type === 'pong');
      await expect(
        adminBWs.nextMatching(
          (m) =>
            m.type === 'session_update' &&
            m.sessionId === STAFF_GROUP_SESSION_ID,
          250,
        ),
      ).rejects.toThrow(/Timed out/);

      // 9. Customer session still rejects another customer's order with invalid_order
      const foreignOrderTempId = `sg-cust-foreign-ord-${ts}`;
      customerWs.sendJson({
        type: 'message',
        tempId: foreignOrderTempId,
        sessionId: customerSession.id,
        senderId: customer.userId,
        senderRole: UserRole.FREE,
        content: 'Trying foreign order in my chat',
        timestamp: new Date().toISOString(),
        orderId: otherOrder.id,
      });
      const foreignAck = await customerWs.nextMatching(
        (m) => m.type === 'ack' && m.tempId === foreignOrderTempId,
      );
      expect(foreignAck.success).toBe(false);
      expect(foreignAck.error).toBe('invalid_order');

      // 10. Only status changes by staff are passed on, with the real status
      const events = [
        { type: 'notifications_resolved', notificationIds: ['x'] },
        { type: 'support_presence', supportOnline: false },
        { type: 'session_update', status: 'CLOSED' },
      ];
      const isListed = (m: Record<string, any>) =>
        m.sessionId === customerSession.id &&
        events.some((event) => event.type === m.type);
      events.forEach((event) =>
        customerWs.sendJson({ ...event, sessionId: customerSession.id }),
      );
      await expect(adminBWs.nextMatching(isListed, 500)).rejects.toThrow(
        /Timed out/,
      );
      events.forEach((event) =>
        adminAWs.sendJson({ ...event, sessionId: customerSession.id }),
      );
      expect(await customerWs.nextMatching(isListed)).toEqual({
        type: 'session_update',
        sessionId: customerSession.id,
        status: 'ACTIVE',
      });
      await expect(customerWs.nextMatching(isListed, 500)).rejects.toThrow(
        /Timed out/,
      );
    } finally {
      await Promise.all([
        adminAWs?.close(),
        adminBWs?.close(),
        demotedWs?.close(),
        customerWs?.close(),
      ]);
      await prisma.userOrder.delete({ where: { id: otherOrder.id } });
      await prisma.chatSession.deleteMany({
        where: { id: { in: [STAFF_GROUP_SESSION_ID, customerSession.id] } },
      });
      await prisma.user.deleteMany({
        where: {
          id: { in: [adminA.userId, adminB.userId, demotedAdmin.userId] },
        },
      });
    }
  });

  it('GET /api/chat/group returns members and recent mentions for staff, 404 for customers, and 405 for POST', async () => {
    const admin = await createNamedStaff(prisma, UserRole.ADMIN, 'Info Admin');
    const superuser = await createNamedStaff(
      prisma,
      UserRole.SUPERUSER,
      'Info Super',
    );
    const deletedAdmin = await createNamedStaff(
      prisma,
      UserRole.ADMIN,
      'Deleted Info Admin',
    );
    await prisma.user.update({
      where: { id: deletedAdmin.userId },
      data: { deletedAt: new Date() },
    });
    const customer = await signupTestUser('staff-group-info-cust');

    await prisma.chatSession.upsert({
      where: { id: STAFF_GROUP_SESSION_ID },
      create: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
      update: { status: 'ACTIVE' },
    });
    const customerSession = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: { connect: { id: customer.userId } },
      },
    });

    const ts = Date.now();
    const orders = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        prisma.userOrder.create({
          data: {
            orderNumber: `GRP-INFO-${ts}-${i}`,
            status: UserOrderStatus.PENDING,
            totalPrice: `${100 + i}.00`,
            userId: customer.userId,
            userName: `Customer ${i}`,
            deliveryAddress: `Ashgabat ${i}`,
            deliveryPhone: `+9936100000${i}`,
            items: {
              create: [{ productName: `Item ${i}`, productPrice: '100.00' }],
            },
          },
        }),
      ),
    );
    const customerOnlyOrder = await prisma.userOrder.create({
      data: {
        orderNumber: `GRP-INFO-CUST-${ts}`,
        status: UserOrderStatus.PENDING,
        totalPrice: '99.00',
        userId: customer.userId,
        userName: 'Customer Only',
        deliveryAddress: 'Ashgabat Cust',
        deliveryPhone: '+99361000099',
        items: {
          create: [{ productName: 'Cust Item', productPrice: '99.00' }],
        },
      },
    });

    const category = await prisma.category.create({
      data: {
        slug: `grp-info-cat-${ts}`,
        name: JSON.stringify({ en: 'Test Cat' }),
      },
    });
    const activeProduct = await prisma.product.create({
      data: {
        slug: `grp-info-active-${ts}`,
        name: JSON.stringify({ en: 'Active Phone' }),
        imgUrls: ['/img/active.jpg'],
        cachedPrice: 500,
        categoryId: category.id,
      },
    });
    const deletedProduct = await prisma.product.create({
      data: {
        slug: `grp-info-deleted-${ts}`,
        name: JSON.stringify({ en: 'Deleted Phone' }),
        imgUrls: ['/img/deleted.jpg'],
        cachedPrice: 400,
        categoryId: category.id,
        deletedAt: new Date(),
      },
    });
    const customerOnlyProduct = await prisma.product.create({
      data: {
        slug: `grp-info-cust-prod-${ts}`,
        name: JSON.stringify({ en: 'Customer Chat Phone' }),
        imgUrls: ['/img/cust.jpg'],
        cachedPrice: 300,
        categoryId: category.id,
      },
    });

    const baseTime = ts - 60_000;
    await prisma.chatMessage.createMany({
      data: [
        ...orders.map((order, i) => ({
          sessionId: STAFF_GROUP_SESSION_ID,
          senderId: admin.userId,
          senderRole: UserRole.ADMIN,
          content: `Order mention ${i}`,
          orderId: order.id,
          createdAt: new Date(baseTime + i * 1000),
        })),
        // Re-mention orders[0] last so it moves to the front without duplicating
        {
          sessionId: STAFF_GROUP_SESSION_ID,
          senderId: superuser.userId,
          senderRole: UserRole.SUPERUSER,
          content: 'Re-mention order 0',
          orderId: orders[0].id,
          createdAt: new Date(baseTime + 10_000),
        },
        {
          sessionId: STAFF_GROUP_SESSION_ID,
          senderId: admin.userId,
          senderRole: UserRole.ADMIN,
          content: 'Active product mention',
          productId: activeProduct.id,
          createdAt: new Date(baseTime + 11_000),
        },
        {
          sessionId: STAFF_GROUP_SESSION_ID,
          senderId: admin.userId,
          senderRole: UserRole.ADMIN,
          content: 'Deleted product mention',
          productId: deletedProduct.id,
          createdAt: new Date(baseTime + 12_000),
        },
        // Mentions in a normal customer chat must not appear
        {
          sessionId: customerSession.id,
          senderId: admin.userId,
          senderRole: UserRole.ADMIN,
          content: 'Customer chat order mention',
          orderId: customerOnlyOrder.id,
          createdAt: new Date(baseTime + 20_000),
        },
        {
          sessionId: customerSession.id,
          senderId: admin.userId,
          senderRole: UserRole.ADMIN,
          content: 'Customer chat product mention',
          productId: customerOnlyProduct.id,
          createdAt: new Date(baseTime + 21_000),
        },
      ],
    });

    try {
      const handler = (await import('@/pages/api/chat/group.page')).default;

      // Customer gets 404
      const asCustomer = createMocks({
        method: 'GET',
        url: '/api/chat/group',
        headers: { authorization: `Bearer ${customer.accessToken}` },
      });
      await handler(
        asCustomer.req as unknown as NextApiRequest,
        asCustomer.res as unknown as NextApiResponse,
      );
      expect(asCustomer.res._getStatusCode()).toBe(404);

      // POST gets 405
      const asPost = createMocks({
        method: 'POST',
        url: '/api/chat/group',
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        asPost.req as unknown as NextApiRequest,
        asPost.res as unknown as NextApiResponse,
      );
      expect(asPost.res._getStatusCode()).toBe(405);

      // Staff gets members + recent orders + recent active products
      const asStaff = createMocks({
        method: 'GET',
        url: '/api/chat/group',
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        asStaff.req as unknown as NextApiRequest,
        asStaff.res as unknown as NextApiResponse,
      );
      expect(asStaff.res._getStatusCode()).toBe(200);
      const body = JSON.parse(asStaff.res._getData() as string);
      expect(body.success).toBe(true);

      const { members, orders: returnedOrders, products } = body.data;
      members.forEach((member: Record<string, unknown>) => {
        expect(Object.keys(member).sort()).toEqual(['id', 'name']);
      });
      const memberIds = members.map((m: { id: string }) => m.id);
      expect(memberIds).toContain(admin.userId);
      expect(memberIds).toContain(superuser.userId);
      expect(memberIds).not.toContain(customer.userId);
      expect(memberIds).not.toContain(deletedAdmin.userId);

      expect(returnedOrders).toHaveLength(5);
      expect(returnedOrders.map((o: { id: string }) => o.id)).toEqual([
        orders[0].id,
        orders[5].id,
        orders[4].id,
        orders[3].id,
        orders[2].id,
      ]);
      expect(returnedOrders[0].customerName).toBe('Customer 0');
      expect(
        returnedOrders.some(
          (o: { id: string }) => o.id === customerOnlyOrder.id,
        ),
      ).toBe(false);

      expect(products).toHaveLength(1);
      expect(products[0].id).toBe(activeProduct.id);
    } finally {
      await prisma.chatSession.deleteMany({
        where: { id: { in: [STAFF_GROUP_SESSION_ID, customerSession.id] } },
      });
      await prisma.userOrder.deleteMany({
        where: {
          id: { in: [...orders.map((o) => o.id), customerOnlyOrder.id] },
        },
      });
      await prisma.product.deleteMany({
        where: {
          id: {
            in: [activeProduct.id, deletedProduct.id, customerOnlyProduct.id],
          },
        },
      });
      await prisma.category.deleteMany({
        where: { id: category.id },
      });
      await prisma.user.deleteMany({
        where: {
          id: { in: [admin.userId, superuser.userId, deletedAdmin.userId] },
        },
      });
    }
  });

  it('createNotificationsForSession for staff group notifies active ADMIN and skips soft-deleted ADMIN', async () => {
    const senderAdmin = await createNamedStaff(
      prisma,
      UserRole.ADMIN,
      'Group Notif Sender',
    );
    const activeAdmin = await createNamedStaff(
      prisma,
      UserRole.ADMIN,
      'Group Notif Active',
    );
    const deletedAdmin = await createNamedStaff(
      prisma,
      UserRole.ADMIN,
      'Group Notif Deleted',
    );
    await prisma.user.update({
      where: { id: deletedAdmin.userId },
      data: { deletedAt: new Date() },
    });

    await prisma.chatSession.upsert({
      where: { id: STAFF_GROUP_SESSION_ID },
      create: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
      update: { status: 'ACTIVE' },
    });

    try {
      const { createNotificationsForSession } = await import(
        '@/ws-server/lib/utils'
      );

      const notifications = await createNotificationsForSession(
        STAFF_GROUP_SESSION_ID,
        senderAdmin.userId,
        'Staff group update',
      );

      const recipientIds = notifications.map((n) => n.userId);
      expect(recipientIds).toContain(activeAdmin.userId);
      expect(recipientIds).not.toContain(deletedAdmin.userId);
      expect(recipientIds).not.toContain(senderAdmin.userId);

      const dbNotifs = await prisma.inAppNotification.findMany({
        where: {
          sessionId: STAFF_GROUP_SESSION_ID,
          userId: {
            in: [senderAdmin.userId, activeAdmin.userId, deletedAdmin.userId],
          },
        },
      });
      expect(dbNotifs.map((n) => n.userId)).toEqual([activeAdmin.userId]);
    } finally {
      await prisma.inAppNotification.deleteMany({
        where: { sessionId: STAFF_GROUP_SESSION_ID },
      });
      await prisma.chatSession.deleteMany({
        where: { id: STAFF_GROUP_SESSION_ID },
      });
      await prisma.user.deleteMany({
        where: {
          id: {
            in: [senderAdmin.userId, activeAdmin.userId, deletedAdmin.userId],
          },
        },
      });
    }
  });
});
