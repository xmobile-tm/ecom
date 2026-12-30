import { PrismaClient, UserRole } from '@prisma/client';
import type { NextApiRequest, NextApiResponse } from 'next';
import http from 'node:http';
import net from 'node:net';
import { createMocks } from 'node-mocks-http';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import { staffDmSessionId } from '@/lib/staffDirectChat';
import { STAFF_GROUP_SESSION_ID } from '@/lib/staffGroupChat';
import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { signupTestUser, type TestSession } from './shared/signup-test-user';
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

describe('one-to-one staff chats, typing, seen and forwarding (integration)', () => {
  let prisma: PrismaClient;
  let a: StaffPrincipal;
  let b: StaffPrincipal;
  let outsider: StaffPrincipal;
  let customer: TestSession;
  let dmId: string;
  let customerSessionId: string;
  let port: number;
  const open: WsTestClient[] = [];

  const connect = async (accessToken: string) => {
    const client = await connectWsWithRetry(
      `ws://127.0.0.1:${port}?accessToken=${encodeURIComponent(accessToken)}`,
    );
    open.push(client);
    await waitUntilReady(client);
    return client;
  };

  const call = async (
    page: 'session' | 'message' | 'orders' | 'staff' | 'rating' | 'notes',
    token: string,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    opts: { query?: Record<string, string>; body?: object } = {},
  ) => {
    const pages = {
      session: () => import('@/pages/api/chat/session.page'),
      message: () => import('@/pages/api/chat/message.page'),
      orders: () => import('@/pages/api/chat/orders.page'),
      staff: () => import('@/pages/api/chat/staff.page'),
      rating: () => import('@/pages/api/chat/rating.page'),
      notes: () => import('@/pages/api/chat/notes.page'),
    };
    const { default: handler } = await pages[page]();
    const { req, res } = createMocks({
      method,
      url: `/api/chat/${page}`,
      headers: { authorization: `Bearer ${token}` },
      ...opts,
    });
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    // eslint-disable-next-line no-underscore-dangle
    return { status: res.statusCode, body: JSON.parse(res._getData()) };
  };

  const nothingArrives = async (
    client: WsTestClient,
    predicate: (msg: Record<string, any>) => boolean,
  ) => {
    client.sendJson({ type: 'ping' });
    await client.nextMatching((m) => m.type === 'pong');
    await expect(client.nextMatching(predicate, 300)).rejects.toThrow(
      /Timed out/,
    );
  };

  const say = (
    who: { userId: string },
    role: UserRole,
    sessionId: string,
    content: string,
    tempId: string,
  ) => ({
    type: 'message',
    tempId,
    sessionId,
    senderId: who.userId,
    senderRole: role,
    content,
    timestamp: new Date().toISOString(),
  });

  beforeAll(async () => {
    const { databaseUrl } = await prepareIntegrationWorker();
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    a = await createStaffPrincipal(prisma, UserRole.ADMIN);
    await new Promise((r) => {
      setTimeout(r, 5);
    });
    b = await createStaffPrincipal(prisma, UserRole.ADMIN);
    outsider = await createStaffPrincipal(prisma, UserRole.SUPERUSER);
    await prisma.user.update({
      where: { id: b.userId },
      data: { name: 'Bahar Admin' },
    });
    customer = await signupTestUser('dm-cust');
    customerSessionId = (
      await prisma.chatSession.create({
        data: {
          status: 'ACTIVE',
          users: { connect: { id: customer.userId } },
        },
      })
    ).id;
    await prisma.chatSession.upsert({
      where: { id: STAFF_GROUP_SESSION_ID },
      create: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
      update: {},
    });
    dmId = staffDmSessionId(a.userId, b.userId);
    port = await getFreePort();
    process.env.NEXT_PUBLIC_WEBSOCKET_PORT = String(port);
    await import('@/ws-server/index');
  }, 180_000);

  afterEach(async () => {
    await Promise.all(open.splice(0).map((client) => client.close()));
  });

  afterAll(async () => {
    await prisma.chatSession.deleteMany({
      where: { id: { in: [dmId, customerSessionId] } },
    });
    await prisma.user.deleteMany({
      where: {
        id: { in: [a.userId, b.userId, outsider.userId, customer.userId] },
      },
    });
    await prisma.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
  });

  it('opens one shared chat for a pair, and only for staff', async () => {
    const [fromA, fromB] = await Promise.all([
      call('session', a.accessToken, 'POST', { body: { peerId: b.userId } }),
      call('session', b.accessToken, 'POST', { body: { peerId: a.userId } }),
    ]);
    expect(fromA.status).toBe(200);
    expect(fromA.body.data.session.id).toBe(dmId);
    expect(fromB.body.data.session.id).toBe(dmId);
    expect(
      await prisma.user.count({
        where: { chatSessions: { some: { id: dmId } } },
      }),
    ).toBe(2);

    const bad = [customer.userId, a.userId, 'nobody'];
    const results = await Promise.all(
      bad.map((peerId) =>
        call('session', a.accessToken, 'POST', { body: { peerId } }),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([404, 404, 404]);
    expect((await call('staff', customer.accessToken, 'GET')).status).toBe(404);
  });

  it('delivers a private message to the pair only, and hides it on every route', async () => {
    const [wsA, wsB, wsOut, wsCust] = await Promise.all([
      connect(a.accessToken),
      connect(b.accessToken),
      connect(outsider.accessToken),
      connect(customer.accessToken),
    ]);

    const secret = `secret-${Date.now()}`;
    wsA.sendJson(say(a, UserRole.ADMIN, dmId, secret, `dm-${secret}`));
    await wsB.nextMatching((m) => m.type === 'message' && m.content === secret);
    await wsB.nextMatching(
      (m) => m.type === 'notification' && m.notification.content === secret,
    );
    const leaked = (m: Record<string, any>) =>
      JSON.stringify(m).includes(secret);
    await nothingArrives(wsOut, leaked);
    await nothingArrives(wsCust, leaked);

    const notified = await prisma.inAppNotification.findMany({
      where: { sessionId: dmId },
    });
    expect(notified.map((n) => n.userId)).toEqual([b.userId]);
    // A reply must not trigger the "chat answered" clean-up for customers' chats
    expect(notified[0].isRead).toBe(false);

    // History and sending are refused to a superuser who is not in the chat
    wsOut.sendJson({ type: 'get_messages', sessionId: dmId });
    await nothingArrives(wsOut, (m) => m.type === 'history');
    wsOut.sendJson(
      say(outsider, UserRole.SUPERUSER, dmId, 'hi', `out-${secret}`),
    );
    const ack = await wsOut.nextMatching(
      (m) => m.type === 'ack' && m.tempId === `out-${secret}`,
    );
    expect(ack).toMatchObject({ success: false, error: 'wrong_session' });

    const ids = (r: { body: any }) =>
      (r.body.data.sessions ?? r.body.data).map((s: { id: string }) => s.id);
    const out = outsider.accessToken;
    expect(ids(await call('session', out, 'GET'))).not.toContain(dmId);
    expect(
      ids(await call('session', out, 'GET', { query: { id: dmId } })),
    ).toEqual([]);
    expect(
      ids(await call('session', out, 'GET', { query: { q: secret } })),
    ).toEqual([]);
    expect(
      (await call('orders', out, 'GET', { query: { sessionId: dmId } })).status,
    ).toBe(404);
    const row = await prisma.chatMessage.findFirstOrThrow({
      where: { sessionId: dmId },
    });
    expect(
      (await call('message', out, 'DELETE', { body: { messageId: row.id } }))
        .status,
    ).toBe(403);
    expect(
      (
        await call('message', out, 'PATCH', {
          body: { messageId: row.id, isRead: true },
        })
      ).status,
    ).toBe(403);
    expect(
      (await call('session', out, 'DELETE', { body: { sessionId: dmId } }))
        .status,
    ).toBe(403);
    expect(
      (
        await call('session', a.accessToken, 'PATCH', {
          body: { sessionId: dmId, chatStatus: 'CLOSED' },
        })
      ).status,
    ).toBe(403);

    expect(ids(await call('session', b.accessToken, 'GET'))).toContain(dmId);
    expect(
      ids(
        await call('session', b.accessToken, 'GET', { query: { q: secret } }),
      ),
    ).toEqual([dmId]);
  });

  it('shows typing and seen to the other member, never to an outsider', async () => {
    const [wsA, wsB, wsOut] = await Promise.all([
      connect(a.accessToken),
      connect(b.accessToken),
      connect(outsider.accessToken),
    ]);
    [wsA, wsOut].forEach((c) =>
      c.sendJson({ type: 'viewing_session', viewingSessionId: dmId }),
    );
    await nothingArrives(wsOut, (m) => m.type === 'typing');

    wsB.sendJson({ type: 'typing', sessionId: dmId });
    expect(await wsA.nextMatching((m) => m.type === 'typing')).toMatchObject({
      sessionId: dmId,
      senderName: 'Bahar Admin',
    });
    await nothingArrives(wsOut, (m) => m.type === 'typing');

    wsB.sendJson({ type: 'messages_seen', sessionId: dmId });
    const seen = await wsA.nextMatching((m) => m.type === 'messages_seen');
    expect(seen.messageIds.length).toBeGreaterThan(0);
    await nothingArrives(wsOut, (m) => m.type === 'messages_seen');
  });

  it('locks a member out once they stop being staff', async () => {
    await prisma.user.update({
      where: { id: b.userId },
      data: { grade: UserRole.FREE },
    });
    try {
      const { verifySessionParticipant } = await import(
        '@/ws-server/lib/utils'
      );
      expect(
        (await verifySessionParticipant(dmId, b.userId)).isParticipant,
      ).toBe(false);
      const list = await call('session', b.accessToken, 'GET');
      expect(JSON.stringify(list.body)).not.toContain(dmId);
    } finally {
      await prisma.user.update({
        where: { id: b.userId },
        data: { grade: UserRole.ADMIN },
      });
    }
  });

  it('customer chats: staff see "seen" and customers never learn who is typing', async () => {
    const [wsA, wsCust] = await Promise.all([
      connect(a.accessToken),
      connect(customer.accessToken),
    ]);
    const tempId = `cust-${Date.now()}`;
    wsA.sendJson(say(a, UserRole.ADMIN, customerSessionId, 'Hello', tempId));
    const { messageId } = await wsA.nextMatching(
      (m) => m.type === 'ack' && m.tempId === tempId,
    );

    // Staff opening a customer chat records nothing
    wsA.sendJson({ type: 'messages_seen', sessionId: customerSessionId });
    await nothingArrives(wsA, (m) => m.type === 'messages_seen');
    wsCust.sendJson({ type: 'messages_seen', sessionId: customerSessionId });
    const seen = await wsA.nextMatching((m) => m.type === 'messages_seen');
    expect(seen.messageIds).toContain(messageId);

    wsCust.sendJson({
      type: 'viewing_session',
      viewingSessionId: customerSessionId,
    });
    await nothingArrives(wsCust, (m) => m.type === 'typing');
    wsA.sendJson({ type: 'typing', sessionId: customerSessionId });
    const typing = await wsCust.nextMatching((m) => m.type === 'typing');
    expect(typing).toEqual({ type: 'typing', sessionId: customerSessionId });
  });

  it('forwards a customer message once, notifies the mentioned admin, and refuses others', async () => {
    const question = await prisma.chatMessage.create({
      data: {
        sessionId: customerSessionId,
        senderId: customer.userId,
        senderRole: UserRole.FREE,
        content: 'Do you have a red case?',
      },
    });
    const [wsA, wsB, wsCust] = await Promise.all([
      connect(a.accessToken),
      connect(b.accessToken),
      connect(customer.accessToken),
    ]);
    const forward = {
      type: 'forward_message',
      tempId: `fw-${Date.now()}`,
      messageId: question.id,
      comment: 'Who knows? @Bahar Admin',
    };
    wsA.sendJson(forward);
    expect(
      (await wsA.nextMatching((m) => m.type === 'forward_ack')).success,
    ).toBe(true);
    const got = await wsB.nextMatching(
      (m) => m.type === 'message' && m.sessionId === STAFF_GROUP_SESSION_ID,
    );
    expect(got.content).toBe(
      'Who knows? @Bahar Admin\n\nTest User: Do you have a red case?',
    );
    expect(got.tempId).toBe(`forward:${customerSessionId}:${forward.tempId}`);
    const notif = await wsB.nextMatching(
      (m) =>
        m.type === 'notification' &&
        m.notification.sessionId === STAFF_GROUP_SESSION_ID,
    );
    expect(notif.notification.title).toContain('упоминает вас');
    const other = await prisma.inAppNotification.findFirstOrThrow({
      where: { userId: outsider.userId, sessionId: STAFF_GROUP_SESSION_ID },
    });
    expect(other.title).not.toContain('упоминает');

    wsA.sendJson(forward);
    expect(
      (await wsA.nextMatching((m) => m.type === 'forward_ack')).success,
    ).toBe(true);
    expect(
      await prisma.chatMessage.count({ where: { tempId: got.tempId } }),
    ).toBe(1);

    wsCust.sendJson({ ...forward, tempId: 'fw-cust' });
    expect(
      (await wsCust.nextMatching((m) => m.type === 'forward_ack')).success,
    ).toBe(false);
    const dmMessage = await prisma.chatMessage.findFirstOrThrow({
      where: { sessionId: dmId },
    });
    wsA.sendJson({ ...forward, tempId: 'fw-dm', messageId: dmMessage.id });
    expect(
      (await wsA.nextMatching((m) => m.type === 'forward_ack')).success,
    ).toBe(false);
  });

  it('a customer cannot hide a message from staff with a reserved marker', async () => {
    const wsCust = await connect(customer.accessToken);
    const tempId = `order-update:PENDING:${Date.now()}`;
    wsCust.sendJson(
      say(customer, UserRole.FREE, customerSessionId, 'hidden?', tempId),
    );
    expect(
      await wsCust.nextMatching((m) => m.type === 'ack' && m.tempId === tempId),
    ).toMatchObject({ success: false, error: 'invalid_temp_id' });

    // Even a row that already carries it stays visible
    await prisma.chatMessage.create({
      data: {
        sessionId: customerSessionId,
        senderId: customer.userId,
        senderRole: UserRole.FREE,
        content: 'still visible',
        tempId,
      },
    });
    const list = await call('session', a.accessToken, 'GET');
    const chat = list.body.data.find(
      (s: { id: string }) => s.id === customerSessionId,
    );
    expect(chat.messages[0].content).toBe('still visible');
  });

  it('reactions: one each, live and in history, names only for staff', async () => {
    const msg = await prisma.chatMessage.create({
      data: {
        sessionId: customerSessionId,
        senderId: customer.userId,
        senderRole: UserRole.FREE,
        content: 'react to me',
      },
    });
    const [wsA, wsCust] = await Promise.all([
      connect(a.accessToken),
      connect(customer.accessToken),
    ]);
    const react = (emoji: string | null) => ({
      type: 'react',
      messageId: msg.id,
      emoji,
    });
    const next = (c: WsTestClient) =>
      c.nextMatching((m) => m.type === 'reactions');

    wsA.sendJson(react('👍'));
    expect((await next(wsCust)).reactions).toEqual([
      { userId: a.userId, emoji: '👍' },
    ]);
    expect((await next(wsA)).reactions[0].name).toBeTruthy();
    wsA.sendJson(react('✅'));
    expect((await next(wsCust)).reactions).toEqual([
      { userId: a.userId, emoji: '✅' },
    ]);
    // A customer's reaction leaves "awaiting reply" alone
    await next(wsA);
    wsCust.sendJson(react('❤️'));
    expect((await next(wsA)).reactions).toHaveLength(2);

    wsCust.sendJson({ type: 'get_messages', sessionId: customerSessionId });
    const history = await wsCust.nextMatching((m) => m.type === 'history');
    const row = history.messages.find(
      (m: { messageId: string }) => m.messageId === msg.id,
    );
    expect(row.reactions).toHaveLength(2);
    expect(JSON.stringify(row.reactions)).not.toContain('name');

    wsCust.sendJson(react('not-an-emoji'));
    wsA.sendJson(react(null));
    expect((await next(wsA)).reactions).toEqual([
      expect.objectContaining({ userId: customer.userId, emoji: '❤️' }),
    ]);

    // Nobody reacts inside a private chat they are not in
    const dm = await prisma.chatMessage.findFirstOrThrow({
      where: { sessionId: dmId },
    });
    const wsOut = await connect(outsider.accessToken);
    wsOut.sendJson({ type: 'react', messageId: dm.id, emoji: '👍' });
    await nothingArrives(wsOut, (m) => m.type === 'reactions');
    expect(
      await prisma.chatMessageReaction.count({ where: { messageId: dm.id } }),
    ).toBe(0);
  });

  it('pins one group message for all staff; not customers, not other chats', async () => {
    const [group, foreign] = await Promise.all(
      [STAFF_GROUP_SESSION_ID, customerSessionId].map((sessionId) =>
        prisma.chatMessage.create({
          data: {
            sessionId,
            senderId: a.userId,
            senderRole: UserRole.ADMIN,
            content: 'Rate today 19.5',
          },
        }),
      ),
    );
    const [wsA, wsB, wsCust] = await Promise.all([
      connect(a.accessToken),
      connect(b.accessToken),
      connect(customer.accessToken),
    ]);
    const pin = (messageId: string | null) => ({
      type: 'pin_message',
      messageId,
    });
    wsCust.sendJson(pin(group.id));
    wsA.sendJson(pin(foreign.id));
    await nothingArrives(wsB, (m) => m.type === 'pinned_message');

    wsA.sendJson(pin(group.id));
    const event = await wsB.nextMatching((m) => m.type === 'pinned_message');
    expect(event.pinned).toMatchObject({
      messageId: group.id,
      content: 'Rate today 19.5',
    });
    await nothingArrives(wsCust, (m) => m.type === 'pinned_message');
    wsB.sendJson({ type: 'get_messages', sessionId: STAFF_GROUP_SESSION_ID });
    const history = await wsB.nextMatching((m) => m.type === 'history');
    expect(history.pinned.messageId).toBe(group.id);

    await prisma.chatMessage.delete({ where: { id: group.id } });
    wsB.sendJson({ type: 'get_messages', sessionId: STAFF_GROUP_SESSION_ID });
    expect(
      (await wsB.nextMatching((m) => m.type === 'history')).pinned,
    ).toBeNull();
  });

  it('rating: only the customer, only after a closed and answered chat', async () => {
    const other = await signupTestUser('dm-rater');
    const make = (staffAnswered: boolean) =>
      prisma.chatSession.create({
        data: {
          status: 'CLOSED',
          users: { connect: { id: other.userId } },
          messages: staffAnswered
            ? {
                create: {
                  senderId: a.userId,
                  senderRole: UserRole.ADMIN,
                  content: 'Done',
                },
              }
            : undefined,
        },
      });
    try {
      await make(false);
      const ask = () => call('rating', other.accessToken, 'GET');
      expect((await ask()).body.data.sessionId).toBeNull();
      const closed = await make(true);
      expect((await ask()).body.data.sessionId).toBe(closed.id);

      const body = { sessionId: closed.id, good: true };
      const rate = (token: string, extra = {}) =>
        call('rating', token, 'POST', { body: { ...body, ...extra } });
      expect((await rate(customer.accessToken)).status).toBe(404);
      expect((await rate(a.accessToken)).status).toBe(403);
      expect(
        (await rate(other.accessToken, { sessionId: customerSessionId }))
          .status,
      ).toBe(404);
      expect((await rate(other.accessToken)).status).toBe(200);
      expect(
        (await rate(other.accessToken, { comment: ' quick ' })).status,
      ).toBe(200);
      expect((await ask()).body.data.sessionId).toBeNull();

      const row = await prisma.chatSession.findUniqueOrThrow({
        where: { id: closed.id },
      });
      expect(row).toMatchObject({ ratedGood: true, ratingComment: 'quick' });
      expect(row.updatedAt).toEqual(closed.updatedAt);
      const seen = await call('session', a.accessToken, 'GET', {
        query: { id: closed.id },
      });
      expect(seen.body.data[0].ratedGood).toBe(true);
    } finally {
      await prisma.chatSession.deleteMany({
        where: { users: { some: { id: other.userId } } },
      });
      await prisma.user.delete({ where: { id: other.userId } });
    }
  });

  it('notes: staff only, and an admin deletes only their own', async () => {
    const add = (token: string, body: object) =>
      call('notes', token, 'POST', { body });
    const note = { customerId: customer.userId, content: 'Prefers evenings' };
    expect((await add(customer.accessToken, note)).status).toBe(404);
    expect(
      (await add(a.accessToken, { ...note, customerId: b.userId })).status,
    ).toBe(404);
    expect((await add(a.accessToken, { ...note, content: '  ' })).status).toBe(
      400,
    );
    const { status, body } = await add(a.accessToken, note);
    expect(status).toBe(201);

    const query = { customerId: customer.userId };
    expect(
      (await call('notes', customer.accessToken, 'GET', { query })).status,
    ).toBe(404);
    const list = await call('notes', b.accessToken, 'GET', { query });
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].content).toBe('Prefers evenings');
    const own = await call('session', customer.accessToken, 'GET');
    expect(JSON.stringify(own.body)).not.toContain('Prefers');

    const remove = (token: string) =>
      call('notes', token, 'DELETE', { body: { id: body.data.id } });
    expect((await remove(b.accessToken)).status).toBe(404);
    expect((await remove(outsider.accessToken)).status).toBe(200);
  });

  it('passes on only status changes by staff, with the real status', async () => {
    const [wsA, wsCust] = await Promise.all([
      connect(a.accessToken),
      connect(customer.accessToken),
    ]);
    const sessionId = customerSessionId;
    const forged = [
      { type: 'reactions', messageId: 'x', reactions: [] as object[] },
      { type: 'notifications_resolved', notificationIds: ['x'] },
      { type: 'auth_refresh', accessToken: 'x', refreshToken: 'x' },
      { type: 'session_update', status: 'CLOSED' },
    ];
    forged.forEach((event) => wsCust.sendJson({ ...event, sessionId }));
    await nothingArrives(wsA, (m) => forged.some((f) => f.type === m.type));

    forged.slice(0, 3).forEach((e) => wsA.sendJson({ ...e, sessionId }));
    wsA.sendJson({ type: 'session_update', sessionId, status: 'CLOSED' });
    const update = await wsCust.nextMatching(
      (m) => m.type === 'session_update',
    );
    expect(update).toEqual({
      type: 'session_update',
      sessionId,
      status: 'ACTIVE',
    });
    await nothingArrives(wsCust, (m) => forged.some((f) => f.type === m.type));
  });

  it('does not hand out colleagues’ e-mail and phone in a private chat', async () => {
    const { body } = await call('session', a.accessToken, 'POST', {
      body: { peerId: b.userId },
    });
    const peer = body.data.session.users.find(
      (u: { id: string }) => u.id === b.userId,
    );
    expect(peer).toMatchObject({
      name: 'Bahar Admin',
      email: '',
      phoneNumber: null,
    });

    // Nor can they be guessed through search; the name still finds the chat.
    const { email } = await prisma.user.update({
      where: { id: b.userId },
      data: { phoneNumber: '+99365777111' },
    });
    const search = async (q: string) =>
      (
        await call('session', a.accessToken, 'GET', { query: { q } })
      ).body.data.sessions.map((s: { id: string }) => s.id);
    expect(await search(email)).toEqual([]);
    expect(await search('65777111')).toEqual([]);
    expect(await search('Bahar')).toContain(dmId);
  });

  it('the chat server answers only our own processes over HTTP', async () => {
    const { internalAuthHeaders } = await import(
      '@/ws-server/lib/internalAuth'
    );
    // The suite mocks fetch, so talk to the server directly.
    const post = (path: string, headers: Record<string, string>) =>
      new Promise<number | undefined>((resolve, reject) => {
        const req = http.request(
          { host: '127.0.0.1', port, path, method: 'POST', headers },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          },
        );
        req.on('error', reject);
        req.end(JSON.stringify({ userId: 'x', notifications: [] }));
      });
    expect(await post('/notify', {})).toBe(403);
    expect(await post('/chat-message', { 'x-internal-auth': 'wrong' })).toBe(
      403,
    );
    expect(await post('/notify', internalAuthHeaders())).toBe(200);
  });

  it('answers a get_messages frame sent immediately on open before presence_state', async () => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}?accessToken=${encodeURIComponent(customer.accessToken)}`,
    );
    try {
      const history = await new Promise<Record<string, any>>(
        (resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error('Timed out waiting for history frame')),
            10_000,
          );
          ws.once('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
          ws.on('message', (raw) => {
            const parsed = JSON.parse(raw.toString()) as Record<string, any>;
            if (parsed.type === 'history') {
              clearTimeout(timer);
              resolve(parsed);
            }
          });
          ws.once('open', () => {
            ws.send(
              JSON.stringify({
                type: 'get_messages',
                sessionId: customerSessionId,
              }),
            );
          });
        },
      );
      expect(history.sessionId).toBe(customerSessionId);
      expect(history.cursorId).toBeNull();
      expect(Array.isArray(history.messages)).toBe(true);
    } finally {
      if (
        ws.readyState === WebSocket.OPEN ||
        ws.readyState === WebSocket.CONNECTING
      ) {
        await new Promise<void>((res) => {
          ws.once('close', () => res());
          ws.close();
        });
      }
    }
  });
});
