import { randomUUID } from 'node:crypto';
import { NotificationType, PrismaClient, UserRole } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

describe('resolveStaffChatNotifications (integration)', () => {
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

  it('marks only unread staff CHAT_MESSAGE notifications for the session as read and is idempotent', async () => {
    const suffix = randomUUID();

    const [freeUser, admin1, admin2] = await Promise.all([
      prisma.user.create({
        data: {
          name: 'Customer Free',
          email: `chat-answered-free-${suffix}@test.local`,
          password: 'hashed-password',
          grade: UserRole.FREE,
        },
      }),
      prisma.user.create({
        data: {
          name: 'Admin One',
          email: `chat-answered-admin1-${suffix}@test.local`,
          password: 'hashed-password',
          grade: UserRole.ADMIN,
        },
      }),
      prisma.user.create({
        data: {
          name: 'Admin Two',
          email: `chat-answered-admin2-${suffix}@test.local`,
          password: 'hashed-password',
          grade: UserRole.ADMIN,
        },
      }),
    ]);

    const [session, otherSession] = await Promise.all([
      prisma.chatSession.create({
        data: {
          status: 'ACTIVE',
          users: { connect: { id: freeUser.id } },
        },
      }),
      prisma.chatSession.create({
        data: {
          status: 'ACTIVE',
          users: { connect: { id: freeUser.id } },
        },
      }),
    ]);

    const existingReadAt = new Date('2025-01-01T00:00:00.000Z');

    const [
      admin1Unread,
      admin2Unread1,
      admin2Unread2,
      admin2OtherSession,
      freeUnread,
      admin1AlreadyRead,
    ] = await Promise.all([
      prisma.inAppNotification.create({
        data: {
          userId: admin1.id,
          sessionId: session.id,
          type: NotificationType.CHAT_MESSAGE,
          content: 'Customer message 1',
          isRead: false,
        },
      }),
      prisma.inAppNotification.create({
        data: {
          userId: admin2.id,
          sessionId: session.id,
          type: NotificationType.CHAT_MESSAGE,
          content: 'Customer message 1',
          isRead: false,
        },
      }),
      prisma.inAppNotification.create({
        data: {
          userId: admin2.id,
          sessionId: session.id,
          type: NotificationType.CHAT_MESSAGE,
          content: 'Customer message 2',
          isRead: false,
        },
      }),
      prisma.inAppNotification.create({
        data: {
          userId: admin2.id,
          sessionId: otherSession.id,
          type: NotificationType.CHAT_MESSAGE,
          content: 'Other session message',
          isRead: false,
        },
      }),
      prisma.inAppNotification.create({
        data: {
          userId: freeUser.id,
          sessionId: session.id,
          type: NotificationType.CHAT_MESSAGE,
          content: 'Staff reply for customer',
          isRead: false,
        },
      }),
      prisma.inAppNotification.create({
        data: {
          userId: admin1.id,
          sessionId: session.id,
          type: NotificationType.CHAT_MESSAGE,
          content: 'Already read message',
          isRead: true,
          readAt: existingReadAt,
        },
      }),
    ]);

    try {
      const { resolveStaffChatNotifications } = await import(
        '@/ws-server/lib/utils'
      );

      const resolved = await resolveStaffChatNotifications(session.id);

      const byUserId = new Map(
        resolved.map((group) => [
          group.userId,
          [...group.notificationIds].sort(),
        ]),
      );

      expect(resolved).toHaveLength(2);
      expect(byUserId.get(admin1.id)).toEqual([admin1Unread.id]);
      expect(byUserId.get(admin2.id)).toEqual(
        [admin2Unread1.id, admin2Unread2.id].sort(),
      );

      const rows = await prisma.inAppNotification.findMany({
        where: {
          id: {
            in: [
              admin1Unread.id,
              admin2Unread1.id,
              admin2Unread2.id,
              admin2OtherSession.id,
              freeUnread.id,
              admin1AlreadyRead.id,
            ],
          },
        },
      });
      const rowById = new Map(rows.map((row) => [row.id, row]));

      for (const id of [admin1Unread.id, admin2Unread1.id, admin2Unread2.id]) {
        const row = rowById.get(id);
        expect(row?.isRead).toBe(true);
        expect(row?.readAt).toBeInstanceOf(Date);
      }

      const otherRow = rowById.get(admin2OtherSession.id);
      expect(otherRow?.isRead).toBe(false);
      expect(otherRow?.readAt).toBeNull();

      const freeRow = rowById.get(freeUnread.id);
      expect(freeRow?.isRead).toBe(false);
      expect(freeRow?.readAt).toBeNull();

      const alreadyReadRow = rowById.get(admin1AlreadyRead.id);
      expect(alreadyReadRow?.isRead).toBe(true);
      expect(alreadyReadRow?.readAt?.getTime()).toBe(existingReadAt.getTime());

      const secondCall = await resolveStaffChatNotifications(session.id);
      expect(secondCall).toEqual([]);
    } finally {
      await prisma.chatSession.deleteMany({
        where: { id: { in: [session.id, otherSession.id] } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: [freeUser.id, admin1.id, admin2.id] } },
      });
    }
  });
});
