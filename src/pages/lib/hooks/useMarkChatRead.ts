import { isStaffGrade } from '@/lib/roles';
import { isStaffDmSession } from '@/lib/staffDirectChat';
import { useChatContext } from '@/pages/lib/ChatContext';
import { useNotificationContext } from '@/pages/lib/NotificationContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { useWebSocketContext } from '@/pages/lib/WebSocketContext';
import { useCallback, useEffect } from 'react';

const MARK_READ_DEBOUNCE_MS = 1000;

/**
 * Debounces markSessionAsRead for incoming messages from others while the
 * document is visible, and marks read again when the tab becomes visible.
 */
export function useMarkChatRead(sessionId?: string): void {
  const { messages } = useChatContext();
  const { markSessionAsRead } = useNotificationContext();
  const { user } = useUserContext();

  const { isConnected, send } = useWebSocketContext();
  const isStaff = isStaffGrade(user?.grade);

  const markRead = useCallback(
    (id: string) => {
      markSessionAsRead(id).catch(() => {});
      // "Seen" is for staff messages only: read by the customer or by the
      // other admin of a one-to-one chat.
      if (isConnected && (!isStaff || isStaffDmSession(id))) {
        send({ type: 'messages_seen', sessionId: id });
      }
    },
    [markSessionAsRead, isConnected, isStaff, send],
  );

  let latestIncomingMessageId: string | undefined;
  if (sessionId) {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.messageId && m.senderId !== user?.id) {
        latestIncomingMessageId = m.messageId;
        break;
      }
    }
  }

  // Notification rows are stored slightly after the message arrives, so
  // debounce mark-read while the conversation is open and visible.
  useEffect(() => {
    if (!sessionId || !latestIncomingMessageId) return undefined;
    if (
      typeof document === 'undefined' ||
      document.visibilityState !== 'visible'
    ) {
      return undefined;
    }
    const timer = setTimeout(() => {
      if (document.visibilityState === 'visible') {
        markRead(sessionId);
      }
    }, MARK_READ_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [sessionId, latestIncomingMessageId, markRead]);

  useEffect(() => {
    if (!sessionId || typeof document === 'undefined') return undefined;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        markRead(sessionId);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [sessionId, markRead]);
}
