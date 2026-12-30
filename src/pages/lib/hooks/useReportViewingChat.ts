import { setViewedChatSession } from '@/pages/lib/chatViewing';
import { useWebSocketContext } from '@/pages/lib/WebSocketContext';
import { useEffect, useRef } from 'react';

const isVisible = () =>
  typeof document !== 'undefined' && document.visibilityState === 'visible';

export function useReportViewingChat(sessionId?: string): void {
  const { isConnected, send } = useWebSocketContext();
  const isConnectedRef = useRef(isConnected);
  const sendRef = useRef(send);
  const reportedRef = useRef(false);

  isConnectedRef.current = isConnected;
  sendRef.current = send;

  useEffect(() => {
    const clear = () => {
      if (!reportedRef.current) return;
      reportedRef.current = false;
      setViewedChatSession(null);
      if (isConnectedRef.current) {
        sendRef.current({ type: 'viewing_session', viewingSessionId: null });
      }
    };

    const report = (connected: boolean) => {
      if (!sessionId || !isVisible()) {
        clear();
        return;
      }
      reportedRef.current = true;
      setViewedChatSession(sessionId);
      if (connected) {
        sendRef.current({
          type: 'viewing_session',
          viewingSessionId: sessionId,
        });
      }
    };

    report(isConnected);

    if (!sessionId || typeof document === 'undefined') {
      return undefined;
    }

    const handleVisibilityChange = () => {
      report(isConnectedRef.current);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [sessionId, isConnected]);

  // Clear on unmount without flickering null across session switches or disconnects
  useEffect(() => {
    return () => {
      if (!reportedRef.current) return;
      reportedRef.current = false;
      setViewedChatSession(null);
      if (isConnectedRef.current) {
        sendRef.current({ type: 'viewing_session', viewingSessionId: null });
      }
    };
  }, []);
}
