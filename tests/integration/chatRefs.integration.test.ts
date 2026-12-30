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

import { DELIVERY_FEE_ITEM_NAME } from '@/pages/lib/orderDelivery';
import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { signupTestUser } from './shared/signup-test-user';
import { createStaffPrincipal } from './shared/staff-token';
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

    // Attach message listener immediately before awaiting anything so no frame is missed.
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
      // Server may still be finishing connect-time DB queries before registering 'message'.
    }
  }
  throw new Error('WS client did not receive pong');
}

describe('Chat replies & order mentions (integration)', () => {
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

  it('GET /api/chat/orders enforces session customer scoping, excludes guest orders and delivery fee item', async () => {
    const customerA = await signupTestUser('chatrefs-ord-a');
    const customerB = await signupTestUser('chatrefs-ord-b');
    const admin = await createStaffPrincipal(prisma, UserRole.ADMIN);

    const session = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: { connect: { id: customerA.userId } },
      },
    });

    const ts = Date.now();
    const orderA = await prisma.userOrder.create({
      data: {
        orderNumber: `CREF-A-${ts}`,
        status: UserOrderStatus.PENDING,
        totalPrice: '320.00',
        userId: customerA.userId,
        deliveryAddress: 'Ashgabat 1',
        deliveryPhone: '+99361000001',
        items: {
          create: [
            { productName: 'Phone Alpha', productPrice: '300.00', quantity: 1 },
            {
              productName: DELIVERY_FEE_ITEM_NAME,
              productPrice: '20.00',
              quantity: 1,
            },
          ],
        },
      },
    });

    const orderB = await prisma.userOrder.create({
      data: {
        orderNumber: `CREF-B-${ts}`,
        status: UserOrderStatus.IN_PROGRESS,
        totalPrice: '400.00',
        userId: customerB.userId,
        deliveryAddress: 'Ashgabat 2',
        deliveryPhone: '+99361000002',
        items: {
          create: [
            { productName: 'Phone Beta', productPrice: '400.00', quantity: 1 },
          ],
        },
      },
    });

    const guestOrder = await prisma.userOrder.create({
      data: {
        orderNumber: `CREF-G-${ts}`,
        status: UserOrderStatus.PENDING,
        totalPrice: '150.00',
        userId: null,
        guestSessionId: `guest-${ts}`,
        deliveryAddress: 'Ashgabat 3',
        deliveryPhone: '+99361000003',
        items: {
          create: [
            { productName: 'Guest Phone', productPrice: '150.00', quantity: 1 },
          ],
        },
      },
    });

    try {
      const handler = (await import('@/pages/api/chat/orders.page')).default;

      // Customer sees only own orders, with delivery fee item excluded
      const asCustomerA = createMocks({
        method: 'GET',
        url: `/api/chat/orders?sessionId=${session.id}`,
        query: { sessionId: session.id },
        headers: { authorization: `Bearer ${customerA.accessToken}` },
      });
      await handler(
        asCustomerA.req as unknown as NextApiRequest,
        asCustomerA.res as unknown as NextApiResponse,
      );
      expect(asCustomerA.res._getStatusCode()).toBe(200);
      const custData = JSON.parse(asCustomerA.res._getData() as string).data;
      expect(custData).toHaveLength(1);
      expect(custData[0].id).toBe(orderA.id);
      expect(custData[0].orderNumber).toBe(orderA.orderNumber);
      expect(custData[0].productNames).toEqual(['Phone Alpha']);

      // Admin sees only that session's customer's orders (no orderB, no guestOrder)
      const asAdmin = createMocks({
        method: 'GET',
        url: `/api/chat/orders?sessionId=${session.id}`,
        query: { sessionId: session.id },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        asAdmin.req as unknown as NextApiRequest,
        asAdmin.res as unknown as NextApiResponse,
      );
      expect(asAdmin.res._getStatusCode()).toBe(200);
      const adminData = JSON.parse(asAdmin.res._getData() as string).data;
      expect(adminData).toHaveLength(1);
      expect(adminData[0].id).toBe(orderA.id);
      expect(adminData[0].productNames).toEqual(['Phone Alpha']);

      // Another FREE user gets 404
      const asCustomerB = createMocks({
        method: 'GET',
        url: `/api/chat/orders?sessionId=${session.id}`,
        query: { sessionId: session.id },
        headers: { authorization: `Bearer ${customerB.accessToken}` },
      });
      await handler(
        asCustomerB.req as unknown as NextApiRequest,
        asCustomerB.res as unknown as NextApiResponse,
      );
      expect(asCustomerB.res._getStatusCode()).toBe(404);
    } finally {
      await prisma.userOrder.deleteMany({
        where: { id: { in: [orderA.id, orderB.id, guestOrder.id] } },
      });
      await prisma.chatSession.delete({ where: { id: session.id } });
      await prisma.user.delete({ where: { id: admin.userId } });
    }
  });

  it('GET /api/chat/products searches listable products, enforces auth and query limits', async () => {
    const customer = await signupTestUser('chatrefs-prod-cust');
    const admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    const ts = Date.now();
    const token = `Zebraphone${ts}`;

    const cat = await prisma.category.create({
      data: {
        name: JSON.stringify({ en: `ChatRef Cat ${ts}` }),
        slug: `chatrefs-prod-cat-${ts}`,
      },
    });

    const listable = await prisma.product.create({
      data: {
        slug: `chatrefs-listable-${ts}`,
        name: JSON.stringify({ en: `${token} Pro` }),
        categoryId: cat.id,
        imgUrls: ['/media/zebra-pro.webp'],
        tags: [],
        videoUrls: [],
        cachedPrice: 450,
      },
    });
    const deletedProd = await prisma.product.create({
      data: {
        slug: `chatrefs-deleted-${ts}`,
        name: JSON.stringify({ en: `${token} Deleted` }),
        categoryId: cat.id,
        imgUrls: ['/media/zebra-del.webp'],
        tags: [],
        videoUrls: [],
        cachedPrice: 450,
        deletedAt: new Date(),
      },
    });
    const imagelessProd = await prisma.product.create({
      data: {
        slug: `chatrefs-imageless-${ts}`,
        name: JSON.stringify({ en: `${token} Imageless` }),
        categoryId: cat.id,
        imgUrls: [],
        tags: [],
        videoUrls: [],
        cachedPrice: 450,
      },
    });
    const unpricedProd = await prisma.product.create({
      data: {
        slug: `chatrefs-unpriced-${ts}`,
        name: JSON.stringify({ en: `${token} Unpriced` }),
        categoryId: cat.id,
        imgUrls: ['/media/zebra-zero.webp'],
        tags: [],
        videoUrls: [],
        cachedPrice: 0,
      },
    });

    try {
      const handler = (await import('@/pages/api/chat/products.page')).default;

      // 401 without auth
      const noAuth = createMocks({
        method: 'GET',
        url: '/api/chat/products',
      });
      await handler(
        noAuth.req as unknown as NextApiRequest,
        noAuth.res as unknown as NextApiResponse,
      );
      expect(noAuth.res._getStatusCode()).toBe(401);

      // 400 for over-long q (> 100 chars)
      const longQ = 'a'.repeat(101);
      const tooLong = createMocks({
        method: 'GET',
        url: `/api/chat/products?q=${longQ}`,
        query: { q: longQ },
        headers: { authorization: `Bearer ${customer.accessToken}` },
      });
      await handler(
        tooLong.req as unknown as NextApiRequest,
        tooLong.res as unknown as NextApiResponse,
      );
      expect(tooLong.res._getStatusCode()).toBe(400);

      // Customer finds listable product by name; excludes deleted, imageless, unpriced
      const asCustomer = createMocks({
        method: 'GET',
        url: `/api/chat/products?q=${token}`,
        query: { q: token },
        headers: { authorization: `Bearer ${customer.accessToken}` },
      });
      await handler(
        asCustomer.req as unknown as NextApiRequest,
        asCustomer.res as unknown as NextApiResponse,
      );
      expect(asCustomer.res._getStatusCode()).toBe(200);
      const custData = JSON.parse(asCustomer.res._getData() as string).data;
      expect(custData).toHaveLength(1);
      expect(custData[0]).toEqual({
        id: listable.id,
        slug: listable.slug,
        name: listable.name,
        imgUrl: '/media/zebra-pro.webp',
        price: 450,
        outOfStock: false,
      });

      // Admin also gets only listable products (deleted, imageless and unpriced excluded)
      const asAdmin = createMocks({
        method: 'GET',
        url: `/api/chat/products?q=${token}`,
        query: { q: token },
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      await handler(
        asAdmin.req as unknown as NextApiRequest,
        asAdmin.res as unknown as NextApiResponse,
      );
      expect(asAdmin.res._getStatusCode()).toBe(200);
      const adminData = JSON.parse(asAdmin.res._getData() as string).data;
      expect(adminData).toHaveLength(1);
      expect(adminData[0].id).toBe(listable.id);
    } finally {
      await prisma.product.deleteMany({
        where: {
          id: {
            in: [
              listable.id,
              deletedProd.id,
              imagelessProd.id,
              unpricedProd.id,
            ],
          },
        },
      });
      await prisma.category.delete({ where: { id: cat.id } });
      await prisma.user.delete({ where: { id: admin.userId } });
    }
  });

  it('resolveMessageRefs validates order ownership, products and isolates replies to the session', async () => {
    const customerA = await signupTestUser('chatrefs-res-a');
    const customerB = await signupTestUser('chatrefs-res-b');

    const sessionA = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: { connect: { id: customerA.userId } },
      },
      include: { users: true },
    });
    const sessionB = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: { connect: { id: customerB.userId } },
      },
    });

    const ts = Date.now();
    const orderA = await prisma.userOrder.create({
      data: {
        orderNumber: `RES-A-${ts}`,
        status: UserOrderStatus.PENDING,
        totalPrice: '100.00',
        userId: customerA.userId,
        deliveryAddress: 'Addr A',
        deliveryPhone: '+99361000011',
        items: {
          create: [{ productName: 'Item A', productPrice: '100.00' }],
        },
      },
    });
    const orderB = await prisma.userOrder.create({
      data: {
        orderNumber: `RES-B-${ts}`,
        status: UserOrderStatus.PENDING,
        totalPrice: '200.00',
        userId: customerB.userId,
        deliveryAddress: 'Addr B',
        deliveryPhone: '+99361000012',
        items: {
          create: [{ productName: 'Item B', productPrice: '200.00' }],
        },
      },
    });

    const msgInSessionB = await prisma.chatMessage.create({
      data: {
        sessionId: sessionB.id,
        senderId: customerB.userId,
        senderRole: UserRole.FREE,
        content: 'Private message in session B',
      },
    });

    const prodCat = await prisma.category.create({
      data: {
        name: JSON.stringify({ en: `Res Cat ${ts}` }),
        slug: `chatrefs-res-cat-${ts}`,
      },
    });
    const listableProd = await prisma.product.create({
      data: {
        slug: `chatrefs-res-ok-${ts}`,
        name: JSON.stringify({ en: 'Resolvable Phone' }),
        categoryId: prodCat.id,
        imgUrls: ['/media/res-ok.webp'],
        tags: [],
        videoUrls: [],
        cachedPrice: 120,
      },
    });
    const deletedProd = await prisma.product.create({
      data: {
        slug: `chatrefs-res-del-${ts}`,
        name: JSON.stringify({ en: 'Deleted Phone' }),
        categoryId: prodCat.id,
        imgUrls: ['/media/res-del.webp'],
        tags: [],
        videoUrls: [],
        cachedPrice: 120,
        deletedAt: new Date(),
      },
    });

    try {
      const { resolveMessageRefs } = await import('@/ws-server/lib/chatRefs');

      // Own order succeeds
      const ownRes = await resolveMessageRefs(sessionA, { orderId: orderA.id });
      expect(ownRes.ok).toBe(true);
      if (ownRes.ok) {
        expect(ownRes.order?.id).toBe(orderA.id);
        expect(ownRes.order?.productNames).toEqual(['Item A']);
        expect(ownRes.replyTo).toBeNull();
        expect(ownRes.product).toBeNull();
      }

      // Another user's order fails with invalid_order
      const otherOrderRes = await resolveMessageRefs(sessionA, {
        orderId: orderB.id,
      });
      expect(otherOrderRes).toEqual({ ok: false, error: 'invalid_order' });

      // Reply target in another session resolves to null without leaking
      const crossSessionReply = await resolveMessageRefs(sessionA, {
        replyToId: msgInSessionB.id,
      });
      expect(crossSessionReply).toEqual({
        ok: true,
        replyTo: null,
        order: null,
        product: null,
      });

      // Listable product resolves ok
      const prodRes = await resolveMessageRefs(sessionA, {
        productId: listableProd.id,
      });
      expect(prodRes).toEqual({
        ok: true,
        replyTo: null,
        order: null,
        product: {
          id: listableProd.id,
          slug: listableProd.slug,
          name: listableProd.name,
          imgUrl: '/media/res-ok.webp',
          price: 120,
          outOfStock: false,
        },
      });

      // Deleted product resolves ok with product null
      const delProdRes = await resolveMessageRefs(sessionA, {
        productId: deletedProd.id,
      });
      expect(delProdRes).toEqual({
        ok: true,
        replyTo: null,
        order: null,
        product: null,
      });

      // Both orderId and productId together => invalid_refs
      const bothRes = await resolveMessageRefs(sessionA, {
        orderId: orderA.id,
        productId: listableProd.id,
      });
      expect(bothRes).toEqual({ ok: false, error: 'invalid_refs' });
    } finally {
      await prisma.product.deleteMany({
        where: { id: { in: [listableProd.id, deletedProd.id] } },
      });
      await prisma.category.delete({ where: { id: prodCat.id } });
      await prisma.userOrder.deleteMany({
        where: { id: { in: [orderA.id, orderB.id] } },
      });
      await prisma.chatSession.deleteMany({
        where: { id: { in: [sessionA.id, sessionB.id] } },
      });
    }
  });

  it('PATCH /api/chat/message blocks content edits, also for the sender', async () => {
    const sender = await signupTestUser('chatrefs-patch-sender');
    const other = await signupTestUser('chatrefs-patch-other');

    const session = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: { connect: { id: sender.userId } },
      },
    });
    const msg = await prisma.chatMessage.create({
      data: {
        sessionId: session.id,
        senderId: sender.userId,
        senderRole: UserRole.FREE,
        content: 'original content',
      },
    });

    try {
      const handler = (await import('@/pages/api/chat/message.page')).default;

      // Another user cannot edit content -> 403 and DB unchanged
      const forbiddenPatch = createMocks({
        method: 'PATCH',
        url: '/api/chat/message',
        headers: { authorization: `Bearer ${other.accessToken}` },
        body: { messageId: msg.id, content: 'tampered content' },
      });
      await handler(
        forbiddenPatch.req as unknown as NextApiRequest,
        forbiddenPatch.res as unknown as NextApiResponse,
      );
      expect(forbiddenPatch.res._getStatusCode()).toBe(403);

      const unchanged = await prisma.chatMessage.findUnique({
        where: { id: msg.id },
      });
      expect(unchanged?.content).toBe('original content');

      // Sender also cannot edit content -> 403 and DB unchanged
      const senderPatch = createMocks({
        method: 'PATCH',
        url: '/api/chat/message',
        headers: { authorization: `Bearer ${sender.accessToken}` },
        body: { messageId: msg.id, content: 'edited by sender' },
      });
      await handler(
        senderPatch.req as unknown as NextApiRequest,
        senderPatch.res as unknown as NextApiResponse,
      );
      expect(senderPatch.res._getStatusCode()).toBe(403);

      const stillUnchanged = await prisma.chatMessage.findUnique({
        where: { id: msg.id },
      });
      expect(stillUnchanged?.content).toBe('original content');
    } finally {
      await prisma.chatSession.delete({ where: { id: session.id } });
    }
  });

  it('WebSocket round trip resolves refs, strips staff name for customers, rejects foreign orders and keeps refs on duplicate tempId', async () => {
    const customer = await signupTestUser('chatrefs-ws-cust');
    const otherCustomer = await signupTestUser('chatrefs-ws-other');
    const admin = await createStaffPrincipal(prisma, UserRole.ADMIN);

    const session = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: { connect: { id: customer.userId } },
      },
    });

    const ts = Date.now();
    const ownOrder = await prisma.userOrder.create({
      data: {
        orderNumber: `WS-OWN-${ts}`,
        status: UserOrderStatus.IN_PROGRESS,
        totalPrice: '550.00',
        userId: customer.userId,
        deliveryAddress: 'Ashgabat WS 1',
        deliveryPhone: '+99361000021',
        items: {
          create: [
            { productName: 'Galaxy S25', productPrice: '530.00', quantity: 1 },
            {
              productName: DELIVERY_FEE_ITEM_NAME,
              productPrice: '20.00',
              quantity: 1,
            },
          ],
        },
      },
    });

    const otherOrder = await prisma.userOrder.create({
      data: {
        orderNumber: `WS-OTH-${ts}`,
        status: UserOrderStatus.PENDING,
        totalPrice: '999.00',
        userId: otherCustomer.userId,
        deliveryAddress: 'Ashgabat WS 2',
        deliveryPhone: '+99361000022',
        items: {
          create: [
            { productName: 'Other Phone', productPrice: '999.00', quantity: 1 },
          ],
        },
      },
    });

    const wsCat = await prisma.category.create({
      data: {
        name: JSON.stringify({ en: `WS Cat ${ts}` }),
        slug: `chatrefs-ws-cat-${ts}`,
      },
    });
    const wsProduct = await prisma.product.create({
      data: {
        slug: `chatrefs-ws-prod-${ts}`,
        name: JSON.stringify({ en: 'ChatRef Pixel 10' }),
        categoryId: wsCat.id,
        imgUrls: ['/media/chatref-pixel.webp'],
        tags: [],
        videoUrls: [],
        cachedPrice: 799,
      },
    });

    let customerWs: WsTestClient | undefined;
    let adminWs: WsTestClient | undefined;

    try {
      const port = await getFreePort();
      process.env.NEXT_PUBLIC_WEBSOCKET_PORT = String(port);
      await import('@/ws-server/index');

      customerWs = await connectWsWithRetry(
        `ws://127.0.0.1:${port}?accessToken=${encodeURIComponent(customer.accessToken)}`,
      );
      adminWs = await connectWsWithRetry(
        `ws://127.0.0.1:${port}?accessToken=${encodeURIComponent(admin.accessToken)}`,
      );

      await Promise.all([waitUntilReady(customerWs), waitUntilReady(adminWs)]);

      // 1. Admin sends a message
      const adminTempId = `ws-admin-${ts}`;
      adminWs.sendJson({
        type: 'message',
        tempId: adminTempId,
        sessionId: session.id,
        senderId: admin.userId,
        senderRole: UserRole.ADMIN,
        content: 'Hello, how can we help with your order?',
        timestamp: new Date().toISOString(),
      });

      const adminAck = await adminWs.nextMatching(
        (m) => m.type === 'ack' && m.tempId === adminTempId,
      );
      expect(adminAck.success).toBe(true);
      const adminMsgId = adminAck.messageId as string;

      // 2. Customer replies quoting admin's message with their own order
      const replyTempId = `ws-cust-reply-${ts}`;
      customerWs.sendJson({
        type: 'message',
        tempId: replyTempId,
        sessionId: session.id,
        senderId: customer.userId,
        senderRole: UserRole.FREE,
        content: 'When will this order arrive?',
        timestamp: new Date().toISOString(),
        replyToId: adminMsgId,
        orderId: ownOrder.id,
      });

      const [custAck, adminBroadcast] = await Promise.all([
        customerWs.nextMatching(
          (m) => m.type === 'ack' && m.tempId === replyTempId,
        ),
        adminWs.nextMatching(
          (m) =>
            m.type === 'message' &&
            m.sessionId === session.id &&
            m.senderId === customer.userId &&
            m.content === 'When will this order arrive?',
        ),
      ]);

      // Customer's ack has replyTo and order, and NO senderName in replyTo
      expect(custAck.success).toBe(true);
      expect(custAck.replyToId).toBe(adminMsgId);
      expect(custAck.orderId).toBe(ownOrder.id);
      expect(custAck.replyTo).toEqual({
        messageId: adminMsgId,
        senderId: admin.userId,
        senderRole: UserRole.ADMIN,
        content: 'Hello, how can we help with your order?',
      });
      expect('senderName' in custAck.replyTo).toBe(false);
      expect(custAck.order).toMatchObject({
        id: ownOrder.id,
        orderNumber: ownOrder.orderNumber,
        status: UserOrderStatus.IN_PROGRESS,
        totalPrice: '550.00',
        productNames: ['Galaxy S25'],
      });

      // Admin's broadcast includes replyTo.senderName
      expect(adminBroadcast.replyToId).toBe(adminMsgId);
      expect(adminBroadcast.orderId).toBe(ownOrder.id);
      expect(adminBroadcast.replyTo).toEqual({
        messageId: adminMsgId,
        senderId: admin.userId,
        senderRole: UserRole.ADMIN,
        senderName: 'Staff ADMIN',
        content: 'Hello, how can we help with your order?',
      });
      expect(adminBroadcast.order).toMatchObject({
        id: ownOrder.id,
        orderNumber: ownOrder.orderNumber,
        productNames: ['Galaxy S25'],
      });

      // 3. Customer history has replyTo + order and NO senderName in replyTo
      customerWs.sendJson({
        type: 'get_messages',
        sessionId: session.id,
      });
      const history = await customerWs.nextMatching(
        (m) => m.type === 'history' && m.sessionId === session.id,
      );
      const historyReply = history.messages.find(
        (m: Record<string, any>) => m.messageId === custAck.messageId,
      );
      expect(historyReply).toBeTruthy();
      expect(historyReply.replyToId).toBe(adminMsgId);
      expect(historyReply.orderId).toBe(ownOrder.id);
      expect(historyReply.replyTo).toEqual({
        messageId: adminMsgId,
        senderId: admin.userId,
        senderRole: UserRole.ADMIN,
        content: 'Hello, how can we help with your order?',
      });
      expect('senderName' in historyReply.replyTo).toBe(false);
      expect(historyReply.order).toMatchObject({
        id: ownOrder.id,
        orderNumber: ownOrder.orderNumber,
        productNames: ['Galaxy S25'],
      });

      // 4. Customer sending another user's order gets invalid_order and no row is stored
      const badTempId = `ws-cust-bad-order-${ts}`;
      customerWs.sendJson({
        type: 'message',
        tempId: badTempId,
        sessionId: session.id,
        senderId: customer.userId,
        senderRole: UserRole.FREE,
        content: 'Trying foreign order',
        timestamp: new Date().toISOString(),
        orderId: otherOrder.id,
      });

      const badAck = await customerWs.nextMatching(
        (m) => m.type === 'ack' && m.tempId === badTempId,
      );
      expect(badAck.success).toBe(false);
      expect(badAck.error).toBe('invalid_order');

      const storedBad = await prisma.chatMessage.findUnique({
        where: { tempId: badTempId },
      });
      expect(storedBad).toBeNull();

      // 5. Resending the same tempId returns an ack with the same refs
      customerWs.sendJson({
        type: 'message',
        tempId: replyTempId,
        sessionId: session.id,
        senderId: customer.userId,
        senderRole: UserRole.FREE,
        content: 'When will this order arrive?',
        timestamp: new Date().toISOString(),
        replyToId: adminMsgId,
        orderId: ownOrder.id,
      });

      const dupAck = await customerWs.nextMatching(
        (m) => m.type === 'ack' && m.tempId === replyTempId,
      );
      expect(dupAck.success).toBe(true);
      expect(dupAck.messageId).toBe(custAck.messageId);
      expect(dupAck.replyToId).toBe(adminMsgId);
      expect(dupAck.orderId).toBe(ownOrder.id);
      expect(dupAck.replyTo).toEqual(custAck.replyTo);
      expect('senderName' in dupAck.replyTo).toBe(false);
      expect(dupAck.order).toEqual(custAck.order);

      // 6. Customer sends a product mention -> ack, broadcast and history carry it
      const prodTempId = `ws-cust-prod-${ts}`;
      customerWs.sendJson({
        type: 'message',
        tempId: prodTempId,
        sessionId: session.id,
        senderId: customer.userId,
        senderRole: UserRole.FREE,
        content: 'Is this phone in stock?',
        timestamp: new Date().toISOString(),
        productId: wsProduct.id,
      });

      const [prodAck, adminProdBroadcast] = await Promise.all([
        customerWs.nextMatching(
          (m) => m.type === 'ack' && m.tempId === prodTempId,
        ),
        adminWs.nextMatching(
          (m) =>
            m.type === 'message' &&
            m.sessionId === session.id &&
            m.senderId === customer.userId &&
            m.content === 'Is this phone in stock?',
        ),
      ]);

      const expectedProductRef = {
        id: wsProduct.id,
        slug: wsProduct.slug,
        name: wsProduct.name,
        imgUrl: '/media/chatref-pixel.webp',
        price: 799,
        outOfStock: false,
      };

      expect(prodAck.success).toBe(true);
      expect(prodAck.productId).toBe(wsProduct.id);
      expect(prodAck.product).toEqual(expectedProductRef);
      expect(prodAck.orderId).toBeNull();
      expect(prodAck.order).toBeNull();

      expect(adminProdBroadcast.productId).toBe(wsProduct.id);
      expect(adminProdBroadcast.product).toEqual(expectedProductRef);

      customerWs.sendJson({
        type: 'get_messages',
        sessionId: session.id,
      });
      const historyWithProduct = await customerWs.nextMatching(
        (m) => m.type === 'history' && m.sessionId === session.id,
      );
      const historyProdMsg = historyWithProduct.messages.find(
        (m: Record<string, any>) => m.messageId === prodAck.messageId,
      );
      expect(historyProdMsg).toBeTruthy();
      expect(historyProdMsg.productId).toBe(wsProduct.id);
      expect(historyProdMsg.product).toEqual(expectedProductRef);

      // 7. After soft-deleting the product, history has productId set and product null
      await prisma.product.update({
        where: { id: wsProduct.id },
        data: { deletedAt: new Date() },
      });

      customerWs.sendJson({
        type: 'get_messages',
        sessionId: session.id,
      });
      const historyAfterDelete = await customerWs.nextMatching(
        (m) => m.type === 'history' && m.sessionId === session.id,
      );
      const historyDeletedProdMsg = historyAfterDelete.messages.find(
        (m: Record<string, any>) => m.messageId === prodAck.messageId,
      );
      expect(historyDeletedProdMsg).toBeTruthy();
      expect(historyDeletedProdMsg.productId).toBe(wsProduct.id);
      expect(historyDeletedProdMsg.product).toBeNull();

      // 8. Sending orderId and productId together is rejected with invalid_refs and not stored
      const bothTempId = `ws-cust-both-${ts}`;
      customerWs.sendJson({
        type: 'message',
        tempId: bothTempId,
        sessionId: session.id,
        senderId: customer.userId,
        senderRole: UserRole.FREE,
        content: 'Both order and product',
        timestamp: new Date().toISOString(),
        orderId: ownOrder.id,
        productId: wsProduct.id,
      });

      const bothAck = await customerWs.nextMatching(
        (m) => m.type === 'ack' && m.tempId === bothTempId,
      );
      expect(bothAck.success).toBe(false);
      expect(bothAck.error).toBe('invalid_refs');

      const storedBoth = await prisma.chatMessage.findUnique({
        where: { tempId: bothTempId },
      });
      expect(storedBoth).toBeNull();
    } finally {
      await Promise.all([customerWs?.close(), adminWs?.close()]);
      await prisma.product.delete({ where: { id: wsProduct.id } });
      await prisma.category.delete({ where: { id: wsCat.id } });
      await prisma.userOrder.deleteMany({
        where: { id: { in: [ownOrder.id, otherOrder.id] } },
      });
      await prisma.chatSession.delete({ where: { id: session.id } });
      await prisma.user.delete({ where: { id: admin.userId } });
    }
  });

  it('enforces ChatMessage ref FKs, sets ref ids to null on target delete, and cascades session delete with replies', async () => {
    const customer = await signupTestUser('chatrefs-fk');
    const ts = Date.now();

    const session = await prisma.chatSession.create({
      data: {
        status: 'ACTIVE',
        users: { connect: { id: customer.userId } },
      },
    });

    const cat = await prisma.category.create({
      data: {
        name: JSON.stringify({ en: `FK Cat ${ts}` }),
        slug: `chatrefs-fk-cat-${ts}`,
      },
    });

    const product = await prisma.product.create({
      data: {
        slug: `chatrefs-fk-prod-${ts}`,
        name: JSON.stringify({ en: 'FK Phone' }),
        categoryId: cat.id,
        imgUrls: ['/media/fk-phone.webp'],
        tags: [],
        videoUrls: [],
        cachedPrice: 250,
      },
    });

    const order = await prisma.userOrder.create({
      data: {
        orderNumber: `FK-ORD-${ts}`,
        status: UserOrderStatus.PENDING,
        totalPrice: '250.00',
        userId: customer.userId,
        deliveryAddress: 'Ashgabat FK 1',
        deliveryPhone: '+99361000031',
        items: {
          create: [{ productName: 'FK Phone', productPrice: '250.00' }],
        },
      },
    });

    try {
      await expect(
        prisma.chatMessage.create({
          data: {
            sessionId: session.id,
            senderId: customer.userId,
            senderRole: UserRole.FREE,
            content: 'Bad order ref',
            orderId: '00000000-0000-0000-0000-000000000000',
          },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });

      const quotedMsg = await prisma.chatMessage.create({
        data: {
          sessionId: session.id,
          senderId: customer.userId,
          senderRole: UserRole.FREE,
          content: 'Quoted message',
        },
      });
      const replyMsg = await prisma.chatMessage.create({
        data: {
          sessionId: session.id,
          senderId: customer.userId,
          senderRole: UserRole.FREE,
          content: 'Reply to quoted message',
          replyToId: quotedMsg.id,
        },
      });
      const orderMsg = await prisma.chatMessage.create({
        data: {
          sessionId: session.id,
          senderId: customer.userId,
          senderRole: UserRole.FREE,
          content: 'Mentioning order',
          orderId: order.id,
        },
      });
      const productMsg = await prisma.chatMessage.create({
        data: {
          sessionId: session.id,
          senderId: customer.userId,
          senderRole: UserRole.FREE,
          content: 'Mentioning product',
          productId: product.id,
        },
      });

      await prisma.chatMessage.delete({ where: { id: quotedMsg.id } });
      await prisma.userOrder.delete({ where: { id: order.id } });
      await prisma.product.delete({ where: { id: product.id } });

      const [afterReply, afterOrder, afterProduct] = await Promise.all([
        prisma.chatMessage.findUnique({ where: { id: replyMsg.id } }),
        prisma.chatMessage.findUnique({ where: { id: orderMsg.id } }),
        prisma.chatMessage.findUnique({ where: { id: productMsg.id } }),
      ]);

      expect(afterReply).not.toBeNull();
      expect(afterReply?.replyToId).toBeNull();
      expect(afterOrder).not.toBeNull();
      expect(afterOrder?.orderId).toBeNull();
      expect(afterProduct).not.toBeNull();
      expect(afterProduct?.productId).toBeNull();

      const parentMsg = await prisma.chatMessage.create({
        data: {
          sessionId: session.id,
          senderId: customer.userId,
          senderRole: UserRole.FREE,
          content: 'Parent before session delete',
        },
      });
      const childReply = await prisma.chatMessage.create({
        data: {
          sessionId: session.id,
          senderId: customer.userId,
          senderRole: UserRole.FREE,
          content: 'Child reply before session delete',
          replyToId: parentMsg.id,
        },
      });

      await prisma.chatSession.delete({ where: { id: session.id } });

      const remaining = await prisma.chatMessage.findMany({
        where: { id: { in: [parentMsg.id, childReply.id] } },
      });
      expect(remaining).toHaveLength(0);
    } finally {
      await prisma.product.deleteMany({ where: { id: product.id } });
      await prisma.category.deleteMany({ where: { id: cat.id } });
      await prisma.userOrder.deleteMany({ where: { id: order.id } });
      await prisma.chatSession.deleteMany({ where: { id: session.id } });
    }
  });
});
