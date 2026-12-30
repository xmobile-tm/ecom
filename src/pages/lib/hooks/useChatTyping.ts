import { useWebSocketContext } from '@/pages/lib/WebSocketContext';
import { useCallback, useEffect, useRef, useState } from 'react';

export const TYPING_SEND_INTERVAL_MS = 3000;
export const TYPING_SHOW_MS = 5000;

/** Returns a function to call on every keystroke; it reports at most every 3 s. */
export function useSendTyping(sessionId?: string): () => void {
  const { isConnected, send } = useWebSocketContext();
  const lastRef = useRef<{ sessionId: string; at: number } | null>(null);

  return useCallback(() => {
    if (!sessionId || !isConnected) return;
    const now = Date.now();
    const last = lastRef.current;
    if (
      last?.sessionId === sessionId &&
      now - last.at < TYPING_SEND_INTERVAL_MS
    ) {
      return;
    }
    lastRef.current = { sessionId, at: now };
    send({ type: 'typing', sessionId });
  }, [sessionId, isConnected, send]);
}

/** Who is typing in this chat now; `name` is empty for customers' eyes. */
export function useTypingIn(sessionId?: string): { name?: string } | null {
  const { subscribe } = useWebSocketContext();
  const [typing, setTyping] = useState<{
    sessionId: string;
    name?: string;
  } | null>(null);

  useEffect(() => {
    if (!sessionId) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      clearTimeout(timer);
      setTyping(null);
    };
    const offTyping = subscribe('typing', (data) => {
      if (data.sessionId !== sessionId) return;
      clearTimeout(timer);
      setTyping({ sessionId, name: data.senderName });
      timer = setTimeout(stop, TYPING_SHOW_MS);
    });
    const offMessage = subscribe('message', (data) => {
      if (data.sessionId === sessionId) stop();
    });
    return () => {
      offTyping();
      offMessage();
      stop();
    };
  }, [sessionId, subscribe]);

  return typing && typing.sessionId === sessionId ? typing : null;
}
