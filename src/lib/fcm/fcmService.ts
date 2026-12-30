import { chatPath } from '@/lib/chatLinks';
import dbClient from '@/lib/dbClient';
import { isStaffGrade } from '@/lib/roles';
import { NotificationType, Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import * as admin from 'firebase-admin';
import fs from 'fs';
import { createOAuth2GoogleapisCredential } from './credential';
import { FCMNotificationPayload, FCMSendResult } from './types';

let firebaseApp: admin.app.App | null = null;

const STALE_TOKEN_ERROR_CODES = new Set([
  'messaging/invalid-registration-token',
  'messaging/registration-token-not-registered',
]);

export const CHAT_ANSWERED_PUSH_TYPE = 'CHAT_ANSWERED';
export const QUIET_ANDROID_CHANNEL_ID = 'xmobile_quiet';

export const CHAT_ANSWERED_LINES = [
  'Расслабьтесь, всё под контролем 😎',
  'Вас подстраховали 🤝',
  'Можно пить чай дальше 🍵',
  'Клиент в надёжных руках 🙌',
  'Кто-то оказался быстрее ⚡',
  'Одной заботой меньше 🎉',
  'Отбой, уже ответили 🫡',
  'Команда не дремлет 💪',
] as const;

const lastChatAnsweredLineIndex = new Map<string, number>();

function pickChatAnsweredLine(userId: string): string {
  const len = CHAT_ANSWERED_LINES.length;
  const prev = lastChatAnsweredLineIndex.get(userId);
  let idx: number;
  if (prev === undefined || len <= 1) {
    idx = Math.floor(Math.random() * len);
  } else {
    idx = Math.floor(Math.random() * (len - 1));
    if (idx >= prev) {
      idx += 1;
    }
  }
  lastChatAnsweredLineIndex.set(userId, idx);
  return CHAT_ANSWERED_LINES[idx];
}

const CHAT_ANSWERED_TTL_MS = 24 * 60 * 60 * 1000;
const CHAT_ANSWERED_REPLY_MAX_LENGTH = 120;

// APNs limit for apns-collapse-id. FCM rejects the whole message over it, for
// Android and web tokens too.
const PUSH_TAG_MAX_BYTES = 64;

/**
 * One tag per chat, so a newer push replaces the older one. Staff one-to-one
 * session ids hold two user ids and don't fit the limit, so those are hashed.
 */
export function chatPushTag(sessionId: string): string {
  const tag = `chat-${sessionId}`;
  if (Buffer.byteLength(tag) <= PUSH_TAG_MAX_BYTES) return tag;
  return `chat-${createHash('sha256').update(sessionId).digest('base64url')}`;
}

/**
 * Initialize Firebase Admin SDK
 */
function initializeOrGetFirebaseApp(): admin.app.App {
  if (firebaseApp) {
    return firebaseApp;
  }

  // Check if app already exists
  try {
    const existingApp = admin.app();
    if (existingApp) {
      firebaseApp = existingApp;
      return firebaseApp;
    }
  } catch (error) {
    // App doesn't exist, continue to initialize
  }

  const credentialsPath = process.env.FIREBASE_ADMIN_SDK_PATH;

  if (!credentialsPath) {
    throw new Error(
      '[FCM Service] FIREBASE_ADMIN_SDK_PATH environment variable is not defined. Cannot initialize Firebase Admin SDK.',
    );
  }

  try {
    const serviceAccountData = fs.readFileSync(credentialsPath, 'utf8');
    const serviceAccount = JSON.parse(serviceAccountData);

    // NOTE: we deliberately do NOT use `admin.credential.cert()`. Its token
    // minting goes to `www.googleapis.com`, which is blocked (DNS sinkhole +
    // SNI filtering) on the Telekom VM. Our credential mints at
    // `oauth2.googleapis.com` instead. Because a custom credential does not
    // carry the project id, we pass `projectId` explicitly so the messaging
    // send URL (fcm.googleapis.com/v1/projects/<id>/messages:send) is built.
    // See src/lib/fcm/credential.ts for the full network context.
    firebaseApp = admin.initializeApp({
      credential: createOAuth2GoogleapisCredential(serviceAccount),
      projectId: serviceAccount.project_id,
    });

    console.log('[FCM Service] Firebase Admin SDK initialized successfully');
    return firebaseApp;
  } catch (error: any) {
    // If app already exists error, try to get existing app
    if (
      error?.code === 'app/invalid-app-options' ||
      error?.code === 'app/duplicate-app'
    ) {
      try {
        firebaseApp = admin.app();
        return firebaseApp;
      } catch (getAppError) {
        console.error(
          '[FCM Service] Failed to get existing Firebase app:',
          getAppError,
        );
      }
    }
    console.error(
      '[FCM Service] Failed to initialize Firebase Admin SDK:',
      error,
    );
    throw error;
  }
}

/**
 * Get active FCM tokens for a user
 */
export async function getActiveFCMTokensForUser(
  userId: string,
  options?: { excludeAppTokens?: boolean },
): Promise<Array<{ id: string; token: string }>> {
  try {
    const tokens = await dbClient.fCMToken.findMany({
      where: {
        userId,
        ...(options?.excludeAppTokens && {
          NOT: { deviceInfo: { startsWith: 'APP:' } },
        }),
      },
      select: {
        id: true,
        token: true,
      },
    });

    return tokens;
  } catch (error) {
    console.error(
      `[FCM Service] Failed to get tokens for user ${userId}:`,
      error,
    );
    return [];
  }
}

async function getUnreadBadgeCount(userId: string): Promise<number> {
  try {
    return await dbClient.inAppNotification.count({
      where: { userId, isRead: false },
    });
  } catch {
    return 1;
  }
}

async function sendToUserTokens(
  userId: string,
  buildMessage: (
    tokens: string[],
  ) =>
    | admin.messaging.MulticastMessage
    | Promise<admin.messaging.MulticastMessage>,
  logLabel: string,
  options?: { excludeAppTokens?: boolean },
): Promise<FCMSendResult> {
  try {
    const app = initializeOrGetFirebaseApp();
    const messaging = admin.messaging(app);

    // Get active tokens for user
    const tokens = await getActiveFCMTokensForUser(userId, options);

    if (tokens.length === 0) {
      return {
        success: false,
        tokensSent: 0,
        tokensFailed: 0,
        failedTokenIds: [],
        noTokens: true,
      };
    }

    const tokenStrings = tokens.map((t) => t.token);

    // Prepare FCM message
    const message = await buildMessage(tokenStrings);

    // Send notification
    const response = await messaging.sendEachForMulticast(message);

    // Process results
    const failedTokenIds: string[] = [];
    let tokensSent = 0;
    let tokensFailed = 0;

    const tokensToDelete: string[] = [];

    // Group failures by error instead of logging per token. sendEachForMulticast
    // fans out one request per token but they all share a single access token, so
    // one failed credential mint fails every token with the *same* error. Since
    // console.error is mirrored to Slack (see src/lib/logger.ts), per-token
    // logging turned one outage into N alerts per send — and the retry job
    // re-entered this same path, multiplying it again on every attempt.
    const failuresByError = new Map<
      string,
      { count: number; sampleToken: string }
    >();

    response.responses.forEach((resp, idx) => {
      const token = tokenStrings[idx];
      const tokenRecord = tokens[idx];

      if (resp.success) {
        tokensSent += 1;
      } else {
        tokensFailed += 1;
        if (tokenRecord) failedTokenIds.push(tokenRecord.id);
        const error = resp.error;

        if (STALE_TOKEN_ERROR_CODES.has(error?.code ?? '')) {
          if (tokenRecord) tokensToDelete.push(tokenRecord.token);
        }

        const key = `${error?.code || 'unknown'}::${error?.message || 'Unknown error'}`;
        const existing = failuresByError.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          failuresByError.set(key, {
            count: 1,
            sampleToken: token.substring(0, 20),
          });
        }
      }
    });

    failuresByError.forEach(({ count, sampleToken }, key) => {
      const [code, errorMessage] = key.split('::');
      // Leads with the notification id: it is stable across the inline attempt
      // and every retry of the same row, which is what lets the Slack throttle
      // (src/lib/alertThrottle.ts) collapse a retry sequence into one alert.
      const log = STALE_TOKEN_ERROR_CODES.has(code)
        ? console.warn
        : console.error;
      log(
        `[FCM Service] ${logLabel} failed for ${count}/${tokenStrings.length} token(s) of user ${userId} — ${code}: ${errorMessage} (e.g. ${sampleToken}...)`,
      );
    });

    if (tokensToDelete.length > 0) {
      try {
        await dbClient.fCMToken.deleteMany({
          where: { token: { in: tokensToDelete } },
        });
        console.log(
          `[FCM Service] Deleted ${tokensToDelete.length} stale FCM token(s)`,
        );
      } catch (dbError) {
        console.error(
          '[FCM Service] Failed to delete stale FCM tokens:',
          dbError,
        );
      }
    }

    return {
      success: tokensSent > 0,
      tokensSent,
      tokensFailed,
      failedTokenIds,
    };
  } catch (error) {
    console.error(
      `[FCM Service] Failed to send FCM notification to user ${userId}:`,
      error,
    );
    return {
      success: false,
      tokensSent: 0,
      tokensFailed: 0,
      failedTokenIds: [],
    };
  }
}

/** Whether a user is shop staff (their chat links point into /admin/chat). */
export async function isStaffUser(userId: string): Promise<boolean> {
  try {
    const u = await dbClient.user.findUnique({
      where: { id: userId },
      select: { grade: true },
    });
    return isStaffGrade(u?.grade);
  } catch {
    return false;
  }
}

/**
 * Send FCM notification to a user
 */
export async function sendFCMNotificationToUser(
  userId: string,
  notification: FCMNotificationPayload,
): Promise<FCMSendResult> {
  const tag = notification.data.sessionId
    ? chatPushTag(notification.data.sessionId)
    : undefined;

  return sendToUserTokens(
    userId,
    async (tokens) => {
      const badge = await getUnreadBadgeCount(userId);
      return {
        notification: {
          title: notification.title,
          body: notification.body,
        },
        data: {
          notificationId: notification.data.notificationId,
          type: notification.data.type,
          click_action: notification.data.click_action,
          title: notification.title,
          body: notification.body,
          ...(notification.data.sessionId && {
            sessionId: notification.data.sessionId,
          }),
          ...(notification.data.orderId && {
            orderId: notification.data.orderId,
          }),
          ...(tag && { tag }),
        },
        android: {
          priority: 'high',
          ttl: 24 * 60 * 60 * 1000,
          notification: {
            channelId: 'xmobile_notifications',
            ...(tag && { tag }),
          },
        },
        apns: {
          ...(tag && { headers: { 'apns-collapse-id': tag } }),
          payload: {
            aps: {
              sound: 'default',
              badge,
            },
          },
        },
        ...(tag && { webpush: { notification: { tag } } }),
        tokens,
      };
    },
    `Notification ${notification.data.notificationId}`,
  );
}

/**
 * Send a quiet replacement push when a staff member answers a customer chat
 */
export async function sendChatAnsweredPush(
  userId: string,
  input: {
    sessionId: string;
    customerName: string;
    staffName: string;
    replyText: string;
  },
): Promise<FCMSendResult> {
  const { sessionId, customerName, staffName, replyText } = input;
  const tag = chatPushTag(sessionId);
  const trimmedReply = replyText.trim();
  const reply =
    trimmedReply.length > CHAT_ANSWERED_REPLY_MAX_LENGTH
      ? `${trimmedReply.slice(0, CHAT_ANSWERED_REPLY_MAX_LENGTH)}…`
      : trimmedReply;
  const title = `✓ ${customerName}`;
  const line = pickChatAnsweredLine(userId);
  const body = `${line}\n${staffName}: ${reply}`;
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://xmobile.com.tm';
  const includeAndroidNotification =
    process.env.CHAT_ANSWERED_ANDROID_PUSH === '1';

  return sendToUserTokens(
    userId,
    async (tokens) => {
      const badge = await getUnreadBadgeCount(userId);
      return {
        data: {
          type: CHAT_ANSWERED_PUSH_TYPE,
          sessionId,
          tag,
          title,
          body,
          silent: '1',
          click_action: `${baseUrl}${chatPath(sessionId, true)}`,
        },
        android: {
          priority: 'normal',
          ttl: CHAT_ANSWERED_TTL_MS,
          ...(includeAndroidNotification && {
            notification: {
              channelId: QUIET_ANDROID_CHANNEL_ID,
              tag,
              title,
              body,
            },
          }),
        },
        apns: {
          headers: {
            'apns-collapse-id': tag,
            'apns-push-type': 'alert',
            'apns-priority': '5',
          },
          payload: {
            aps: {
              alert: { title, body },
              badge,
              'interruption-level': 'passive',
            },
          },
        },
        tokens,
      };
    },
    `Chat-answered push for session ${sessionId}`,
    // The released mobile app shows CHAT_ANSWERED data messages as a loud
    // in-app banner; exclude APP: tokens until the app handles it silently.
    { excludeAppTokens: !includeAndroidNotification },
  );
}

/**
 * Create FCM notification payload from InAppNotification
 */
export function createFCMNotificationPayload(
  notification: {
    id: string;
    type: NotificationType;
    title?: string | null;
    content: string;
    sessionId?: string | null;
    orderId?: string | null;
  },
  baseUrl: string = process.env.NEXT_PUBLIC_BASE_URL ||
    'https://xmobile.com.tm',
  recipientIsStaff: boolean = false,
): FCMNotificationPayload {
  let clickAction = `${baseUrl}/chat`;

  if (notification.type === 'CHAT_MESSAGE' && notification.sessionId) {
    clickAction = `${baseUrl}${chatPath(notification.sessionId, recipientIsStaff)}`;
  } else if (
    notification.type === 'ORDER_STATUS_UPDATE' &&
    notification.orderId
  ) {
    clickAction = `${baseUrl}/orders/${notification.orderId}`;
  } else if (notification.type === 'PRICE_STALENESS') {
    clickAction = `${baseUrl}/admin/prices/update`;
  } else if (notification.type === 'TELEKOM_BALANCE') {
    clickAction = `${baseUrl}/admin/analytics`;
  }

  return {
    title: notification.title || 'Уведомление',
    body: notification.content,
    data: {
      notificationId: notification.id,
      type: notification.type,
      click_action: clickAction,
      ...(notification.sessionId && { sessionId: notification.sessionId }),
      ...(notification.orderId && { orderId: notification.orderId }),
    },
  };
}

/**
 * updateMany with 3 attempts (200ms·n backoff); never throws, logs on final
 * failure. A delivery-status write that never lands leaves the row PENDING,
 * so the batch job re-sends a push the user already got — worth retrying a
 * couple of likely-transient DB blips. updateMany (vs update) also makes a
 * row deleted mid-flight a no-op instead of a P2025 throw.
 */
export async function updateNotificationWithRetry(
  where: Prisma.InAppNotificationWhereInput,
  data: Prisma.InAppNotificationUpdateManyMutationInput,
): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await dbClient.inAppNotification.updateMany({ where, data });
      return;
    } catch (error) {
      if (attempt === 3) {
        console.error(
          `[FCM Service] Failed to update notification status (${JSON.stringify(where)}) after ${attempt} attempts:`,
          error,
        );
        return;
      }
      await new Promise((r) => {
        setTimeout(r, 200 * attempt);
      });
    }
  }
}

/**
 * Record the outcome of a send attempt on the InAppNotification row so the
 * batch-runner retry job (scripts/batch-runner/jobs/notification-retry.ts) can
 * pick up anything that didn't reach the user. `delivered` = FCM accepted OR
 * WS fallback delivered. Failures land as PENDING (nextRetryAt=null) so the job
 * retries on its next tick.
 */
export async function recordNotificationDelivery(
  notificationId: string,
  delivered: boolean,
): Promise<void> {
  const data = {
    lastAttemptAt: new Date(),
    deliveryStatus: (delivered ? 'SENT' : 'PENDING') as 'SENT' | 'PENDING',
  };

  // The inline send and the batch retry job can race on the same row (e.g. a
  // slow FCM call still in flight when the retry job's next tick picks the
  // same PENDING row up). A failed attempt must never downgrade a row the
  // other side already marked SENT, or a real delivery gets endlessly
  // re-retried (and can even end up reported as permanently failed) despite
  // already having reached the user. Only the successful case is allowed to
  // write unconditionally.
  const where = delivered
    ? { id: notificationId }
    : { id: notificationId, deliveryStatus: { not: 'SENT' as const } };

  await updateNotificationWithRetry(where, data);
}

/**
 * Send notification with FCM first, then fallback to WebSocket server if FCM fails
 * This is used from Next.js API routes
 */
export async function sendFCMWithCallbackFallback(
  targetUserId: string,
  notification: {
    id: string;
    type: NotificationType;
    title?: string | null;
    content: string;
    sessionId?: string | null;
    orderId?: string | null;
  },
  sendToWebSocketServer: (
    userId: string,
    notifications: any[],
  ) => Promise<boolean>,
): Promise<boolean> {
  try {
    // Try FCM first
    const fcmPayload = createFCMNotificationPayload(
      notification,
      undefined,
      await isStaffUser(targetUserId),
    );
    const fcmResult = await sendFCMNotificationToUser(targetUserId, fcmPayload);

    if (fcmResult.success && fcmResult.tokensSent > 0) {
      // FCM succeeded
      await recordNotificationDelivery(notification.id, true);
      return true;
    }

    // FCM failed, try WebSocket fallback
    const wsResult = await sendToWebSocketServer(targetUserId, [notification]);
    await recordNotificationDelivery(notification.id, wsResult);
    return wsResult;
  } catch (error) {
    console.error(
      `[FCM Service] Error sending notification ${notification.id} to user ${targetUserId}:`,
      error,
    );
    // Try WebSocket as last resort
    try {
      const wsResult = await sendToWebSocketServer(targetUserId, [
        notification,
      ]);
      await recordNotificationDelivery(notification.id, wsResult);
      return wsResult;
    } catch (wsError) {
      console.error(
        `[FCM Service] WebSocket fallback also failed for notification ${notification.id}:`,
        wsError,
      );
      return false;
    }
  }
}
