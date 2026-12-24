import dbClient from '@/lib/dbClient';
import type { InAppNotification } from '@/pages/lib/types';
import type { AuthenticatedConnection } from '@/ws-server/lib/types';
import { WebSocket } from 'ws';

export const VIEWING_PUSH_DELAY_MS = 8000;

export function isUserViewingSession(
  connections: Map<string, Set<AuthenticatedConnection>>,
  userId: string,
  sessionId: string,
): boolean {
  const userConnections = connections.get(userId);
  if (!userConnections) {
    return false;
  }

  return Array.from(userConnections).some(
    (conn) =>
      conn.readyState === WebSocket.OPEN && conn.viewingSessionId === sessionId,
  );
}

export async function notifyUnlessReading(
  connections: Map<string, Set<AuthenticatedConnection>>,
  notification: InAppNotification,
  send: () => Promise<unknown>,
): Promise<void> {
  if (
    !notification.sessionId ||
    !isUserViewingSession(
      connections,
      notification.userId,
      notification.sessionId,
    )
  ) {
    await send();
    return;
  }

  // Delay instead of suppressing: the page marks messages read within ~1s when
  // really on screen, so a stale viewing state only delays a push.
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, VIEWING_PUSH_DELAY_MS);
    timer.unref?.();
  });

  let shouldSend = true;
  try {
    const row = await dbClient.inAppNotification.findUnique({
      where: { id: notification.id },
      select: { isRead: true },
    });
    if (!row || row.isRead) {
      shouldSend = false;
    }
  } catch {
    shouldSend = true;
  }

  if (shouldSend) {
    await send();
  }
}
