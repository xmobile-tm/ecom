import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CHAT_ANSWERED_LINES,
  CHAT_ANSWERED_PUSH_TYPE,
  QUIET_ANDROID_CHANNEL_ID,
  chatPushTag,
  sendChatAnsweredPush,
  sendFCMNotificationToUser,
} from '@/lib/fcm/fcmService';
import { FCMNotificationPayload } from '@/lib/fcm/types';
import { staffDmSessionId } from '@/lib/staffDirectChat';

const {
  mockFindMany,
  mockDeleteMany,
  mockCount,
  mockSendEachForMulticast,
  mockApp,
} = vi.hoisted(() => ({
  mockFindMany: vi.fn(),
  mockDeleteMany: vi.fn(),
  mockCount: vi.fn(),
  mockSendEachForMulticast: vi.fn(),
  mockApp: { name: 'test-app' },
}));

vi.mock('@/lib/dbClient', () => ({
  default: {
    fCMToken: { findMany: mockFindMany, deleteMany: mockDeleteMany },
    inAppNotification: { count: mockCount, updateMany: vi.fn() },
  },
}));

vi.mock('firebase-admin', () => ({
  // initializeOrGetFirebaseApp() short-circuits on an existing app, so mocking
  // app() keeps the credential/fs path out of these tests entirely.
  app: () => mockApp,
  messaging: () => ({ sendEachForMulticast: mockSendEachForMulticast }),
  initializeApp: vi.fn(),
}));

const sampleTokens = [{ id: 'id0', token: 'tok0'.padEnd(30, 'x') }];

const originalAndroidFlag = process.env.CHAT_ANSWERED_ANDROID_PUSH;
const originalBaseUrl = process.env.NEXT_PUBLIC_BASE_URL;

describe('FCM chat push tagging, badge count, and chat-answered push', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindMany.mockResolvedValue(sampleTokens);
    mockDeleteMany.mockResolvedValue({ count: 0 });
    mockCount.mockResolvedValue(3);
    mockSendEachForMulticast.mockResolvedValue({
      responses: [{ success: true }],
    });
    delete process.env.CHAT_ANSWERED_ANDROID_PUSH;
    delete process.env.NEXT_PUBLIC_BASE_URL;
  });

  afterEach(() => {
    vi.restoreAllMocks();

    if (originalAndroidFlag === undefined) {
      delete process.env.CHAT_ANSWERED_ANDROID_PUSH;
    } else {
      process.env.CHAT_ANSWERED_ANDROID_PUSH = originalAndroidFlag;
    }

    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_BASE_URL = originalBaseUrl;
    }
  });

  it('exports expected constants and builds chat push tags', () => {
    expect(CHAT_ANSWERED_PUSH_TYPE).toBe('CHAT_ANSWERED');
    expect(QUIET_ANDROID_CHANNEL_ID).toBe('xmobile_quiet');
    expect(CHAT_ANSWERED_LINES).toEqual([
      'Расслабьтесь, всё под контролем 😎',
      'Вас подстраховали 🤝',
      'Можно пить чай дальше 🍵',
      'Клиент в надёжных руках 🙌',
      'Кто-то оказался быстрее ⚡',
      'Одной заботой меньше 🎉',
      'Отбой, уже ответили 🫡',
      'Команда не дремлет 💪',
    ]);
    expect(chatPushTag('sess-42')).toBe('chat-sess-42');
  });

  it('keeps staff one-to-one chat tags within the 64-byte APNs limit', () => {
    const a = 'bc693cde-c110-4cad-bcb0-bf7db8e66ccc';
    const b = '5e133c08-b08c-44f7-8152-f2e9ee5e3138';
    const c = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const tag = chatPushTag(staffDmSessionId(a, b));

    expect(Buffer.byteLength(tag)).toBeLessThanOrEqual(64);
    expect(chatPushTag(staffDmSessionId(b, a))).toBe(tag);
    expect(chatPushTag(staffDmSessionId(a, c))).not.toBe(tag);
    // Customer chats keep their readable tag.
    expect(chatPushTag(a)).toBe(`chat-${a}`);
  });

  describe('sendFCMNotificationToUser', () => {
    it('adds android tag, apns-collapse-id, and data.tag for chat pushes with sessionId', async () => {
      const payload: FCMNotificationPayload = {
        title: 'New chat message',
        body: 'Hello there',
        data: {
          notificationId: 'notif-1',
          type: 'CHAT_MESSAGE',
          sessionId: 'sess-123',
          click_action: 'https://xmobile.com.tm/chat?sessionId=sess-123',
        },
      };

      await sendFCMNotificationToUser('user-1', payload);

      expect(mockSendEachForMulticast).toHaveBeenCalledTimes(1);
      const message = mockSendEachForMulticast.mock.calls[0][0];
      expect(message.android.notification.tag).toBe('chat-sess-123');
      expect(message.apns.headers).toEqual({
        'apns-collapse-id': 'chat-sess-123',
      });
      expect(message.webpush).toEqual({
        notification: { tag: 'chat-sess-123' },
      });
      expect(message.data.tag).toBe('chat-sess-123');
      expect(message.data.sessionId).toBe('sess-123');
      expect(message.apns.payload.aps.sound).toBe('default');
    });

    it('adds no tag or collapse-id for non-chat pushes without sessionId', async () => {
      const payload: FCMNotificationPayload = {
        title: 'Order updated',
        body: 'Your order is ready',
        data: {
          notificationId: 'notif-2',
          type: 'ORDER_STATUS_UPDATE',
          orderId: 'order-9',
          click_action: 'https://xmobile.com.tm/orders/order-9',
        },
      };

      await sendFCMNotificationToUser('user-1', payload);

      const message = mockSendEachForMulticast.mock.calls[0][0];
      expect(message.android.notification.tag).toBeUndefined();
      expect('tag' in message.android.notification).toBe(false);
      expect(message.apns.headers).toBeUndefined();
      expect('headers' in message.apns).toBe(false);
      expect('webpush' in message).toBe(false);
      expect(message.data.tag).toBeUndefined();
      expect('tag' in message.data).toBe(false);
    });

    it('uses mocked unread count for apns badge', async () => {
      mockCount.mockResolvedValueOnce(7);
      const payload: FCMNotificationPayload = {
        title: 'Title',
        body: 'Body',
        data: {
          notificationId: 'notif-3',
          type: 'CHAT_MESSAGE',
          sessionId: 'sess-1',
          click_action: 'https://xmobile.com.tm/chat?sessionId=sess-1',
        },
      };

      await sendFCMNotificationToUser('user-7', payload);

      expect(mockCount).toHaveBeenCalledWith({
        where: { userId: 'user-7', isRead: false },
      });
      const message = mockSendEachForMulticast.mock.calls[0][0];
      expect(message.apns.payload.aps.badge).toBe(7);
    });

    it('falls back to badge 1 when unread count query throws', async () => {
      mockCount.mockRejectedValueOnce(new Error('db unavailable'));
      const payload: FCMNotificationPayload = {
        title: 'Title',
        body: 'Body',
        data: {
          notificationId: 'notif-4',
          type: 'ORDER_STATUS_UPDATE',
          click_action: 'https://xmobile.com.tm/orders/1',
        },
      };

      await sendFCMNotificationToUser('user-8', payload);

      const message = mockSendEachForMulticast.mock.calls[0][0];
      expect(message.apns.payload.aps.badge).toBe(1);
    });

    it('queries all active user tokens without excluding native app tokens', async () => {
      const payload: FCMNotificationPayload = {
        title: 'Title',
        body: 'Body',
        data: {
          notificationId: 'notif-5',
          type: 'CHAT_MESSAGE',
          sessionId: 'sess-2',
          click_action: 'https://xmobile.com.tm/chat?sessionId=sess-2',
        },
      };

      await sendFCMNotificationToUser('user-9', payload);

      expect(mockFindMany).toHaveBeenCalledWith({
        where: { userId: 'user-9' },
        select: { id: true, token: true },
      });
    });
  });

  describe('sendChatAnsweredPush', () => {
    it('sends passive APNs alert with no top-level notification, no sound, and data-only Android without env flag', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0);
      mockCount.mockResolvedValueOnce(4);

      const result = await sendChatAnsweredPush('staff-passive', {
        sessionId: 'sess-55',
        customerName: 'Aman',
        staffName: 'Merjen',
        replyText: 'We have it in stock',
      });

      const expectedBody = `${CHAT_ANSWERED_LINES[0]}\nMerjen: We have it in stock`;

      expect(result.success).toBe(true);
      expect(mockSendEachForMulticast).toHaveBeenCalledTimes(1);
      const message = mockSendEachForMulticast.mock.calls[0][0];

      expect('notification' in message).toBe(false);
      expect('webpush' in message).toBe(false);
      expect(message.data).toEqual({
        type: CHAT_ANSWERED_PUSH_TYPE,
        sessionId: 'sess-55',
        tag: 'chat-sess-55',
        title: '✓ Aman',
        body: expectedBody,
        silent: '1',
        click_action: 'https://xmobile.com.tm/admin/chat?session=sess-55',
      });

      expect(message.android).toEqual({
        priority: 'normal',
        ttl: 24 * 60 * 60 * 1000,
      });
      expect('notification' in message.android).toBe(false);

      expect(message.apns).toEqual({
        headers: {
          'apns-collapse-id': 'chat-sess-55',
          'apns-push-type': 'alert',
          'apns-priority': '5',
        },
        payload: {
          aps: {
            alert: {
              title: '✓ Aman',
              body: expectedBody,
            },
            badge: 4,
            'interruption-level': 'passive',
          },
        },
      });
      expect('sound' in message.apns.payload.aps).toBe(false);
    });

    it('includes quiet-channel Android notification only when CHAT_ANSWERED_ANDROID_PUSH is 1', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0);
      process.env.CHAT_ANSWERED_ANDROID_PUSH = '1';

      await sendChatAnsweredPush('staff-android-1', {
        sessionId: 'sess-77',
        customerName: 'Berdi',
        staffName: 'Selbi',
        replyText: 'Sent the details',
      });

      const expectedBody = `${CHAT_ANSWERED_LINES[0]}\nSelbi: Sent the details`;
      const message = mockSendEachForMulticast.mock.calls[0][0];
      expect('notification' in message).toBe(false);
      expect(message.android).toEqual({
        priority: 'normal',
        ttl: 24 * 60 * 60 * 1000,
        notification: {
          channelId: QUIET_ANDROID_CHANNEL_ID,
          tag: 'chat-sess-77',
          title: '✓ Berdi',
          body: expectedBody,
        },
      });
    });

    it('keeps Android data-only when CHAT_ANSWERED_ANDROID_PUSH is set to a non-1 value', async () => {
      process.env.CHAT_ANSWERED_ANDROID_PUSH = '0';

      await sendChatAnsweredPush('staff-android-0', {
        sessionId: 'sess-78',
        customerName: 'Berdi',
        staffName: 'Selbi',
        replyText: 'Done',
      });

      const message = mockSendEachForMulticast.mock.calls[0][0];
      expect('notification' in message.android).toBe(false);
    });

    it('trims replyText and truncates with ellipsis only when longer than 120 chars', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0);

      const exact120 = 'a'.repeat(120);
      await sendChatAnsweredPush('staff-truncate', {
        sessionId: 'sess-120',
        customerName: 'Customer',
        staffName: 'Staff',
        replyText: `   ${exact120}   `,
      });

      const exactMsg = mockSendEachForMulticast.mock.calls[0][0];
      const expectedExactBody = `${CHAT_ANSWERED_LINES[0]}\nStaff: ${exact120}`;
      expect(exactMsg.data.body).toBe(expectedExactBody);
      expect(exactMsg.apns.payload.aps.alert.body).toBe(expectedExactBody);

      const over120 = `${'b'.repeat(120)}xyz`;
      await sendChatAnsweredPush('staff-truncate', {
        sessionId: 'sess-121',
        customerName: 'Customer',
        staffName: 'Staff',
        replyText: `  ${over120}  `,
      });

      const truncatedMsg = mockSendEachForMulticast.mock.calls[1][0];
      const expectedTruncatedBody = `${CHAT_ANSWERED_LINES[1]}\nStaff: ${'b'.repeat(120)}…`;
      expect(truncatedMsg.data.body).toBe(expectedTruncatedBody);
      expect(truncatedMsg.apns.payload.aps.alert.body).toBe(
        expectedTruncatedBody,
      );
    });

    it('never repeats the same rotating line on consecutive pushes for the same user, even with constant Math.random', async () => {
      for (const constant of [0, 0.5, 0.9999]) {
        const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(constant);
        const userId = `staff-const-${constant}`;
        const pickedLines: string[] = [];

        for (let i = 0; i < 6; i += 1) {
          await sendChatAnsweredPush(userId, {
            sessionId: `sess-const-${constant}-${i}`,
            customerName: 'Aman',
            staffName: 'Merjen',
            replyText: 'Handled',
          });

          const call =
            mockSendEachForMulticast.mock.calls[
              mockSendEachForMulticast.mock.calls.length - 1
            ][0];
          const [line, rest] = call.data.body.split('\n');
          expect(CHAT_ANSWERED_LINES).toContain(line);
          expect(rest).toBe('Merjen: Handled');
          if (i > 0) {
            expect(line).not.toBe(pickedLines[i - 1]);
          }
          pickedLines.push(line);
        }

        randomSpy.mockRestore();
      }
    });

    it('never repeats a line across many consecutive pushes to the same user with varying Math.random', async () => {
      let prevLine: string | undefined;

      for (let i = 0; i < 30; i += 1) {
        await sendChatAnsweredPush('staff-random-seq', {
          sessionId: `sess-seq-${i}`,
          customerName: 'Aman',
          staffName: 'Merjen',
          replyText: `Reply ${i}`,
        });

        const call = mockSendEachForMulticast.mock.calls[i][0];
        const [line, rest] = call.data.body.split('\n');
        expect(CHAT_ANSWERED_LINES).toContain(line);
        expect(rest).toBe(`Merjen: Reply ${i}`);
        if (prevLine !== undefined) {
          expect(line).not.toBe(prevLine);
        }
        prevLine = line;
      }
    });

    it('uses the exact same body in data.body, apns alert, and Android notification block', async () => {
      process.env.CHAT_ANSWERED_ANDROID_PUSH = '1';

      await sendChatAnsweredPush('staff-same-body', {
        sessionId: 'sess-same-body',
        customerName: 'Berdi',
        staffName: 'Selbi',
        replyText: 'On it',
      });

      const message = mockSendEachForMulticast.mock.calls[0][0];
      const [line, rest] = message.data.body.split('\n');
      expect(CHAT_ANSWERED_LINES).toContain(line);
      expect(rest).toBe('Selbi: On it');
      expect(message.apns.payload.aps.alert.body).toBe(message.data.body);
      expect(message.android.notification.body).toBe(message.data.body);
    });

    it('uses NEXT_PUBLIC_BASE_URL for click_action and falls back badge to 1 on count error', async () => {
      process.env.NEXT_PUBLIC_BASE_URL = 'https://staging.xmobile.com.tm';
      mockCount.mockRejectedValueOnce(new Error('count failed'));

      await sendChatAnsweredPush('staff-3', {
        sessionId: 'sess-99',
        customerName: 'Jeren',
        staffName: 'Dowran',
        replyText: 'Answered',
      });

      const message = mockSendEachForMulticast.mock.calls[0][0];
      expect(message.data.click_action).toBe(
        'https://staging.xmobile.com.tm/admin/chat?session=sess-99',
      );
      expect(message.apns.payload.aps.badge).toBe(1);
    });

    it('returns noTokens without calling FCM when user has no active tokens', async () => {
      mockFindMany.mockResolvedValueOnce([]);

      const result = await sendChatAnsweredPush('staff-empty', {
        sessionId: 'sess-0',
        customerName: 'Aman',
        staffName: 'Merjen',
        replyText: 'Hi',
      });

      expect(result).toEqual({
        success: false,
        tokensSent: 0,
        tokensFailed: 0,
        failedTokenIds: [],
        noTokens: true,
      });
      expect(mockSendEachForMulticast).not.toHaveBeenCalled();
    });

    it('excludes native APP: tokens when CHAT_ANSWERED_ANDROID_PUSH is unset', async () => {
      await sendChatAnsweredPush('staff-web-only', {
        sessionId: 'sess-filter-1',
        customerName: 'Aman',
        staffName: 'Merjen',
        replyText: 'Handled',
      });

      expect(mockFindMany).toHaveBeenCalledWith({
        where: {
          userId: 'staff-web-only',
          NOT: { deviceInfo: { startsWith: 'APP:' } },
        },
        select: { id: true, token: true },
      });
    });

    it('queries all tokens including APP: when CHAT_ANSWERED_ANDROID_PUSH is 1', async () => {
      process.env.CHAT_ANSWERED_ANDROID_PUSH = '1';

      await sendChatAnsweredPush('staff-all-tokens', {
        sessionId: 'sess-filter-2',
        customerName: 'Aman',
        staffName: 'Merjen',
        replyText: 'Handled',
      });

      expect(mockFindMany).toHaveBeenCalledWith({
        where: { userId: 'staff-all-tokens' },
        select: { id: true, token: true },
      });
    });

    it('logs with the chat-answered session label on send failure', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockSendEachForMulticast.mockResolvedValueOnce({
        responses: [
          {
            success: false,
            error: { code: 'messaging/internal-error', message: 'boom' },
          },
        ],
      });

      try {
        const result = await sendChatAnsweredPush('staff-4', {
          sessionId: 'sess-err',
          customerName: 'Aman',
          staffName: 'Merjen',
          replyText: 'Hi',
        });

        expect(result.success).toBe(false);
        expect(result.tokensFailed).toBe(1);
        expect(errorSpy).toHaveBeenCalledTimes(1);
        expect(errorSpy.mock.calls[0].join(' ')).toContain(
          '[FCM Service] Chat-answered push for session sess-err failed for 1/1 token(s) of user staff-4',
        );
      } finally {
        errorSpy.mockRestore();
      }
    });
  });
});
