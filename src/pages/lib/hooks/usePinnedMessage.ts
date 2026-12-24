import { isStaffGroupSession } from '@/lib/staffGroupChat';
import type { ChatPinnedMessage } from '@/pages/lib/types';
import { useWebSocketContext } from '@/pages/lib/WebSocketContext';
import { useCallback, useEffect, useState } from 'react';

/** The staff group's pinned message; it comes with the chat history. */
export function usePinnedMessage(sessionId?: string): {
  pinned: ChatPinnedMessage | null;
  pin: (messageId: string | null) => void;
} {
  const { isConnected, send, subscribe } = useWebSocketContext();
  const [pinned, setPinned] = useState<ChatPinnedMessage | null>(null);
  const active = isStaffGroupSession(sessionId);

  useEffect(() => {
    setPinned(null);
    if (!active) return undefined;
    const onEvent = (data: {
      sessionId: string;
      pinned?: ChatPinnedMessage | null;
    }) => {
      if (isStaffGroupSession(data.sessionId) && data.pinned !== undefined) {
        setPinned(data.pinned);
      }
    };
    const offHistory = subscribe('history', onEvent);
    const offPinned = subscribe('pinned_message', onEvent);
    return () => {
      offHistory();
      offPinned();
    };
  }, [active, subscribe]);

  const pin = useCallback(
    (messageId: string | null) => {
      if (isConnected) send({ type: 'pin_message', messageId });
    },
    [isConnected, send],
  );

  return { pinned: active ? pinned : null, pin };
}
