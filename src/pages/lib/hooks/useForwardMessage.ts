import { useWebSocketContext } from '@/pages/lib/WebSocketContext';
import { useCallback, useEffect, useRef } from 'react';
import { v4 as uuidv4 } from 'uuid';

export const FORWARD_TIMEOUT_MS = 10_000;

/** Sends a customer's message to the staff group; resolves to "it arrived". */
export function useForwardMessage(): (
  messageId: string,
  comment: string,
) => Promise<boolean> {
  const { isConnected, send, subscribe } = useWebSocketContext();
  const pendingRef = useRef(new Map<string, (ok: boolean) => void>());

  useEffect(
    () =>
      subscribe('forward_ack', (data) => {
        pendingRef.current.get(data.tempId)?.(Boolean(data.success));
      }),
    [subscribe],
  );

  return useCallback(
    (messageId, comment) => {
      if (!isConnected) return Promise.resolve(false);
      const tempId = uuidv4();
      return new Promise<boolean>((resolve) => {
        const finish = (ok: boolean) => {
          pendingRef.current.delete(tempId);
          resolve(ok);
        };
        const timer = setTimeout(() => finish(false), FORWARD_TIMEOUT_MS);
        pendingRef.current.set(tempId, (ok) => {
          clearTimeout(timer);
          finish(ok);
        });
        send({ type: 'forward_message', tempId, messageId, comment });
      });
    },
    [isConnected, send],
  );
}
