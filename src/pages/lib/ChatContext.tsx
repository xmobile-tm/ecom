import { orderUpdateStatus } from '@/lib/orderUpdateMessage';
import { isStaffGrade } from '@/lib/roles';
/* eslint-disable no-use-before-define */
import BASE_URL from '@/lib/ApiEndpoints';
import { unansweredMessageId } from '@/pages/lib/adminBadges';
import { clearChatDrafts } from '@/pages/lib/chatDrafts';
import { CHAT_MESSAGES_PAGE_SIZE } from '@/pages/lib/constants';
import { useUserContext } from '@/pages/lib/UserContext';
import { useWebSocketContext } from '@/pages/lib/WebSocketContext';
import {
  ChatMessage,
  ChatOrderRef,
  ChatProductRef,
  ChatReplyPreview,
  ChatSession,
} from '@/pages/lib/types';
import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { v4 as uuidv4 } from 'uuid';

export const CHAT_SEND_TIMEOUT_MS = 15000;
export const CHAT_LOAD_OLDER_TIMEOUT_MS = 15000;
export const CHAT_HISTORY_TIMEOUT_MS = 8000;
export const CHAT_HISTORY_MAX_TRIES = 3;
export const CHAT_CACHE_SESSIONS = 10;

export type ChatHistoryStatus = 'idle' | 'loading' | 'ready' | 'failed';

interface CachedSessionHistory {
  messages: ChatMessage[];
  hasOlder: boolean;
}

const toWirePayload = (message: ChatMessage) => ({
  type: 'message' as const,
  tempId: message.tempId,
  content: message.content,
  sessionId: message.sessionId,
  senderId: message.senderId,
  senderRole: message.senderRole,
  timestamp: message.timestamp || new Date().toISOString(),
  ...(message.replyToId ? { replyToId: message.replyToId } : {}),
  ...(message.orderId ? { orderId: message.orderId } : {}),
  ...(message.productId ? { productId: message.productId } : {}),
});

const applyMessageToSessions = (
  sessions: ChatSession[],
  data: ChatMessage,
): ChatSession[] => {
  if (orderUpdateStatus(data) !== null) return sessions;
  const index = sessions.findIndex((s) => s.id === data.sessionId);
  if (index === -1) return sessions;

  const target = sessions[index];
  const last = target.messages?.[0];
  const currentRaw = last?.createdAt ?? last?.date;
  const incomingRaw = data.date ?? data.createdAt;
  const currentMs = currentRaw ? new Date(currentRaw).getTime() : NaN;
  const incomingMs = incomingRaw ? new Date(incomingRaw).getTime() : NaN;
  if (
    !Number.isNaN(currentMs) &&
    !Number.isNaN(incomingMs) &&
    incomingMs < currentMs
  ) {
    return sessions;
  }

  const lastMessage: Partial<ChatMessage> = {
    ...(data.messageId ? { messageId: data.messageId } : {}),
    senderId: data.senderId,
    senderRole: data.senderRole,
    ...(data.senderName ? { senderName: data.senderName } : {}),
    content: data.content,
    createdAt: data.date,
  };
  const updated: ChatSession = {
    ...target,
    updatedAt: data.date ?? target.updatedAt,
    messages: [lastMessage],
  };

  return [updated, ...sessions.slice(0, index), ...sessions.slice(index + 1)];
};

interface ChatContextProps {
  isConnected: boolean;
  /**
   * Users the server currently holds an open socket for. Only ever populated
   * for admins -- a customer's snapshot is empty by design, so reading this in
   * customer-facing UI will silently show everyone as offline.
   */
  onlineUserIds: Set<string>;
  /** Whether any admin is connected, i.e. is the support desk staffed. */
  isSupportOnline: boolean;
  messages: ChatMessage[];
  sessions: ChatSession[];
  currentSession: ChatSession | undefined;
  hasOlder: boolean;
  isLoadingOlder: boolean;
  historyStatus: ChatHistoryStatus;
  sendMessage: (
    content: string,
    refs?: {
      replyTo?: ChatReplyPreview | null;
      order?: ChatOrderRef | null;
      product?: ChatProductRef | null;
    },
  ) => void;
  retryMessage: (tempId: string) => void;
  /** Sets my reaction to a message; null takes it back. */
  reactToMessage: (messageId: string, emoji: string | null) => void;
  loadOlder: () => void;
  joinSession: (sessionId: string, known?: ChatSession) => Promise<boolean>;
  loadMessages: (sessionId: string, cursorId?: string) => Promise<void>;
  loadSessions: () => Promise<ChatSession[] | null>;
  createSession: () => Promise<ChatSession | null>;
  endSession: (sessionId: string) => Promise<void>;
  markSessionAnswered: (sessionId: string) => Promise<void>;
  setSessions: React.Dispatch<React.SetStateAction<ChatSession[]>>;
  setCurrentSession: React.Dispatch<
    React.SetStateAction<ChatSession | undefined>
  >;
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  isChatPopupOpen: boolean;
  chatPopupSessionId?: string;
  openChatPopup: (sessionId?: string) => void;
  closeChatPopup: () => void;
}

const ChatContext = createContext<ChatContextProps>({
  isConnected: false,
  onlineUserIds: new Set<string>(),
  isSupportOnline: false,
  messages: [],
  sessions: [],
  currentSession: undefined,
  hasOlder: false,
  isLoadingOlder: false,
  historyStatus: 'idle',
  sendMessage: () => {},
  retryMessage: () => {},
  reactToMessage: () => {},
  loadOlder: () => {},
  joinSession: async () => false,
  loadMessages: async () => {},
  loadSessions: async () => null,
  createSession: async () => null,
  endSession: async () => {},
  markSessionAnswered: async () => {},
  setSessions: () => {},
  setCurrentSession: () => {},
  setMessages: () => {},
  isChatPopupOpen: false,
  chatPopupSessionId: undefined,
  openChatPopup: () => {},
  closeChatPopup: () => {},
});

export const useChatContext = () => useContext(ChatContext);

export const ChatContextProvider = ({ children }: { children: ReactNode }) => {
  const { user, accessToken } = useUserContext();
  const { isConnected, send, subscribe } = useWebSocketContext();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [currentSession, setCurrentSession] = useState<ChatSession>();
  const [hasOlder, setHasOlder] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [historyStatus, setHistoryStatus] = useState<ChatHistoryStatus>('idle');
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(
    () => new Set<string>(),
  );
  const [isSupportOnline, setIsSupportOnline] = useState(false);
  const [isChatPopupOpen, setIsChatPopupOpen] = useState(false);
  const [chatPopupSessionId, setChatPopupSessionId] = useState<
    string | undefined
  >(undefined);

  const openChatPopup = useCallback((sessionId?: string) => {
    setChatPopupSessionId(sessionId);
    setIsChatPopupOpen(true);
  }, []);

  const closeChatPopup = useCallback(() => {
    setIsChatPopupOpen(false);
    setChatPopupSessionId(undefined);
  }, []);

  const popupUserIdRef = useRef<string | undefined>(undefined);
  const sessionRef = useRef<ChatSession | undefined>(currentSession);
  const sessionsRef = useRef<ChatSession[]>(sessions);
  const messagesRef = useRef<ChatMessage[]>(messages);
  const hasOlderRef = useRef(hasOlder);
  const historyStatusRef = useRef<ChatHistoryStatus>(historyStatus);
  const isConnectedRef = useRef(isConnected);
  const unsentRef = useRef<Map<string, ChatMessage[]>>(new Map());
  const historyCacheRef = useRef<Map<string, CachedSessionHistory>>(new Map());
  const sendTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );
  const pendingHistoryRef = useRef<{
    sessionId: string;
    attempt: number;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const pendingOlderRef = useRef(false);
  const loadOlderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasConnectedRef = useRef(false);
  const wasConnectedRef = useRef(false);
  const needsResyncRef = useRef(false);
  const isAdminRef = useRef(false);
  isAdminRef.current = !!user && isStaffGrade(user.grade);
  sessionRef.current = currentSession;
  messagesRef.current = messages;
  hasOlderRef.current = hasOlder;
  historyStatusRef.current = historyStatus;
  isConnectedRef.current = isConnected;

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  const clearSendTimer = useCallback((tempId?: string) => {
    if (!tempId) return;
    const timer = sendTimersRef.current.get(tempId);
    if (timer !== undefined) {
      clearTimeout(timer);
      sendTimersRef.current.delete(tempId);
    }
  }, []);

  const clearAllSendTimers = useCallback(() => {
    sendTimersRef.current.forEach((timer) => clearTimeout(timer));
    sendTimersRef.current.clear();
  }, []);

  const updateHasOlder = useCallback((value: boolean) => {
    hasOlderRef.current = value;
    setHasOlder(value);
  }, []);

  const updateHistoryStatus = useCallback(
    (
      next:
        | ChatHistoryStatus
        | ((prev: ChatHistoryStatus) => ChatHistoryStatus),
    ) => {
      if (typeof next === 'function') {
        const resolved = next(historyStatusRef.current);
        historyStatusRef.current = resolved;
        setHistoryStatus(resolved);
      } else {
        historyStatusRef.current = next;
        setHistoryStatus(next);
      }
    },
    [],
  );

  const clearPendingHistory = useCallback(() => {
    const pending = pendingHistoryRef.current;
    if (pending?.timer !== null && pending?.timer !== undefined) {
      clearTimeout(pending.timer);
    }
    pendingHistoryRef.current = null;
  }, []);

  const requestHistory = useCallback(
    (
      sessionId: string,
      payload: {
        type: 'get_messages';
        sessionId: string;
        cursorId?: undefined;
      },
    ) => {
      if (!isConnectedRef.current) return;
      if (pendingHistoryRef.current?.sessionId === sessionId) return;
      if (pendingHistoryRef.current) {
        clearPendingHistory();
      }

      const alreadyReady =
        historyStatusRef.current === 'ready' &&
        sessionRef.current?.id === sessionId;
      updateHistoryStatus(alreadyReady ? 'ready' : 'loading');

      const scheduleAttempt = (attempt: number) => {
        const timer = setTimeout(() => {
          const current = pendingHistoryRef.current;
          if (
            !current ||
            current.sessionId !== sessionId ||
            current.attempt !== attempt
          ) {
            return;
          }
          if (!isConnectedRef.current || sessionRef.current?.id !== sessionId) {
            clearPendingHistory();
            return;
          }
          if (attempt < CHAT_HISTORY_MAX_TRIES) {
            scheduleAttempt(attempt + 1);
            return;
          }
          clearPendingHistory();
          updateHistoryStatus((prev) =>
            prev === 'ready' ? 'ready' : 'failed',
          );
        }, CHAT_HISTORY_TIMEOUT_MS);

        pendingHistoryRef.current = { sessionId, attempt, timer };
        send(payload);
      };

      scheduleAttempt(1);
    },
    [clearPendingHistory, send, updateHistoryStatus],
  );

  const resetLoadOlder = useCallback(() => {
    if (loadOlderTimerRef.current !== null) {
      clearTimeout(loadOlderTimerRef.current);
      loadOlderTimerRef.current = null;
    }
    pendingOlderRef.current = false;
    setIsLoadingOlder(false);
  }, []);

  const findUnsentSession = useCallback((tempId: string): string | null => {
    let found: string | null = null;
    unsentRef.current.forEach((list, sid) => {
      if (found === null && list.some((m) => m.tempId === tempId)) {
        found = sid;
      }
    });
    return found;
  }, []);

  const removeUnsentByTempId = useCallback(
    (tempId: string): boolean => {
      const sid = findUnsentSession(tempId);
      if (!sid) return false;
      const remaining = (unsentRef.current.get(sid) ?? []).filter(
        (m) => m.tempId !== tempId,
      );
      if (remaining.length > 0) {
        unsentRef.current.set(sid, remaining);
      } else {
        unsentRef.current.delete(sid);
      }
      return true;
    },
    [findUnsentSession],
  );

  const markUnsentError = useCallback(
    (tempId: string, onlyIfSending = false): boolean => {
      const sid = findUnsentSession(tempId);
      if (!sid) return false;
      const list = unsentRef.current.get(sid) ?? [];
      unsentRef.current.set(
        sid,
        list.map((m) =>
          m.tempId === tempId && (!onlyIfSending || m.status === 'sending')
            ? { ...m, status: 'error' }
            : m,
        ),
      );
      return true;
    },
    [findUnsentSession],
  );

  const stashAndRestoreUnsent = useCallback(
    (targetSessionId: string): boolean => {
      const unsentMap = unsentRef.current;
      const serverBySession = new Map<string, ChatMessage[]>();

      messagesRef.current.forEach((m) => {
        if (
          m.type === 'message' &&
          m.tempId &&
          !m.messageId &&
          (m.status === 'sending' || m.status === 'error')
        ) {
          const existing = unsentMap.get(m.sessionId) ?? [];
          if (!existing.some((e) => e.tempId === m.tempId)) {
            unsentMap.set(m.sessionId, [...existing, m]);
          }
          return;
        }
        if (m.messageId && m.sessionId) {
          const list = serverBySession.get(m.sessionId);
          if (list) {
            list.push(m);
          } else {
            serverBySession.set(m.sessionId, [m]);
          }
        }
      });

      const cache = historyCacheRef.current;
      // Only cache transcripts whose history actually loaded; a lone live
      // message arriving before the first page is not a usable cache entry.
      if (historyStatusRef.current === 'ready') {
        serverBySession.forEach((list, sid) => {
          const trimmed = list.length > CHAT_MESSAGES_PAGE_SIZE;
          const messagesToStore = trimmed
            ? list.slice(-CHAT_MESSAGES_PAGE_SIZE)
            : list;
          const hasOlderToStore = trimmed ? true : hasOlderRef.current;
          cache.delete(sid);
          cache.set(sid, {
            messages: messagesToStore,
            hasOlder: hasOlderToStore,
          });
          while (cache.size > CHAT_CACHE_SESSIONS) {
            const oldestKey = cache.keys().next().value;
            if (oldestKey === undefined) break;
            cache.delete(oldestKey);
          }
        });
      }

      const cached = cache.get(targetSessionId);
      if (cached) {
        cache.delete(targetSessionId);
        cache.set(targetSessionId, cached);
      }

      const restoredUnsent = unsentMap.get(targetSessionId) ?? [];
      unsentMap.delete(targetSessionId);

      const restored = cached
        ? [...cached.messages, ...restoredUnsent]
        : restoredUnsent;
      messagesRef.current = restored;
      setMessages(restored);
      updateHasOlder(cached ? cached.hasOlder : false);
      return Boolean(cached && cached.messages.length > 0);
    },
    [updateHasOlder],
  );

  const startSendTimer = useCallback(
    (tempId: string) => {
      clearSendTimer(tempId);
      const timer = setTimeout(() => {
        sendTimersRef.current.delete(tempId);
        setMessages((prev) =>
          prev.map((m) =>
            m.tempId === tempId && m.status === 'sending'
              ? { ...m, status: 'error' }
              : m,
          ),
        );
        markUnsentError(tempId, true);
      }, CHAT_SEND_TIMEOUT_MS);
      sendTimersRef.current.set(tempId, timer);
    },
    [clearSendTimer, markUnsentError],
  );

  useEffect(
    () => () => {
      clearAllSendTimers();
      clearPendingHistory();
      if (loadOlderTimerRef.current !== null) {
        clearTimeout(loadOlderTimerRef.current);
        loadOlderTimerRef.current = null;
      }
    },
    [clearAllSendTimers, clearPendingHistory],
  );

  useEffect(() => {
    const pending = pendingHistoryRef.current;
    if (pending && pending.sessionId !== currentSession?.id) {
      clearPendingHistory();
    }
  }, [currentSession?.id, clearPendingHistory]);

  // Reset all chat state when the signed-in user changes (e.g. sign-out then sign-in as different user)
  useEffect(() => {
    clearAllSendTimers();
    clearPendingHistory();
    unsentRef.current.clear();
    historyCacheRef.current.clear();
    resetLoadOlder();
    updateHasOlder(false);
    updateHistoryStatus('idle');
    setSessions([]);
    messagesRef.current = [];
    setMessages([]);
    sessionRef.current = undefined;
    setCurrentSession(undefined);
    // Presence is scoped to who you are: an admin's roster must not survive
    // into a customer session on the same device.
    setOnlineUserIds(new Set<string>());
    setIsSupportOnline(false);
    // Not when the user first loads: /chat asks for the popup in that same
    // commit, and closing it here would undo that.
    if (popupUserIdRef.current && popupUserIdRef.current !== user?.id) {
      setIsChatPopupOpen(false);
      setChatPopupSessionId(undefined);
      clearChatDrafts();
    }
    popupUserIdRef.current = user?.id;
  }, [
    user?.id,
    clearAllSendTimers,
    clearPendingHistory,
    resetLoadOlder,
    updateHasOlder,
    updateHistoryStatus,
  ]);

  const loadSessions = useCallback(async (): Promise<ChatSession[] | null> => {
    try {
      const res = await fetch(`${BASE_URL}/api/chat/session`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const data = await res.json();
      if (data.success) {
        sessionsRef.current = data.data;
        setSessions(data.data);
        return data.data;
      }
    } catch (err) {
      console.error(err);
    }
    return null;
  }, [accessToken]);

  const loadMessages = useCallback(
    async (sessionId: string, cursorId?: string) => {
      if (!isConnected) {
        console.warn('WebSocket not connected, cannot load messages');
        return;
      }
      if (cursorId !== undefined) {
        send({
          type: 'get_messages',
          sessionId,
          cursorId,
        });
        return;
      }
      requestHistory(sessionId, {
        type: 'get_messages',
        sessionId,
        cursorId: undefined,
      });
    },
    [isConnected, send, requestHistory],
  );

  // Presence subscriptions are registered at mount, NOT gated on isConnected.
  //
  // The server pushes `presence_state` the instant the socket opens, without
  // being asked. Registering the handler from an effect that waits for
  // isConnected loses that race every time: isConnected only flips in the
  // socket's onopen, and the effect reacting to it does not run until React
  // has committed that re-render -- by which point the snapshot has already
  // been dispatched to an empty subscriber set and dropped. Transitions kept
  // working, so the symptom was the subtle one: everybody reads as offline
  // until something happens to change.
  //
  // Effects run child-first, so this registers before WebSocketContext's own
  // effect has even constructed the socket. `subscribe` is stable, so the
  // handlers survive reconnects and catch the replayed snapshot too.
  useEffect(() => {
    const unsubscribePresenceState = subscribe('presence_state', (data) => {
      setOnlineUserIds(new Set<string>(data.onlineUserIds ?? []));
      setIsSupportOnline(Boolean(data.supportOnline));
    });

    const unsubscribePresenceUpdate = subscribe('presence_update', (data) => {
      setOnlineUserIds((prev) => {
        const next = new Set(prev);
        if (data.online) {
          next.add(data.userId);
        } else {
          next.delete(data.userId);
        }
        return next;
      });
    });

    const unsubscribeSupportPresence = subscribe('support_presence', (data) => {
      setIsSupportOnline(Boolean(data.supportOnline));
    });

    return () => {
      unsubscribePresenceState();
      unsubscribePresenceUpdate();
      unsubscribeSupportPresence();
    };
  }, [subscribe]);

  // Subscribe to WebSocket messages for chat
  useEffect(() => {
    if (!isConnected) {
      // Our own socket is down, so every cached presence value is a claim
      // about a server we can no longer hear from. Drop them: showing a stale
      // "online" is worse than showing nothing, and the server replays a full
      // snapshot the moment we reconnect anyway.
      setOnlineUserIds(new Set<string>());
      setIsSupportOnline(false);
      // In-flight timers won't get an ack on a dead socket; status stays
      // 'sending' so reconnect will resend them and restart their timers.
      clearAllSendTimers();
      clearPendingHistory();
      resetLoadOlder();
      wasConnectedRef.current = false;
      needsResyncRef.current = hasConnectedRef.current;
      return undefined;
    }

    const unsubscribeAck = subscribe('ack', (data) => {
      clearSendTimer(data.tempId);

      // An ack for a backgrounded chat must not mutate currentSession (e.g. closing it).
      if (data.tempId && findUnsentSession(data.tempId) !== null) {
        if (data.success) {
          removeUnsentByTempId(data.tempId);
        } else {
          markUnsentError(data.tempId);
        }
        return;
      }

      if (data.success) {
        if (!data.tempId) return;
        const refPatch: Partial<
          Pick<
            ChatMessage,
            | 'replyTo'
            | 'order'
            | 'product'
            | 'replyToId'
            | 'orderId'
            | 'productId'
          >
        > = {};
        if ('replyTo' in data) refPatch.replyTo = data.replyTo;
        if ('order' in data) refPatch.order = data.order;
        if ('product' in data) refPatch.product = data.product;
        if ('replyToId' in data) refPatch.replyToId = data.replyToId;
        if ('orderId' in data) refPatch.orderId = data.orderId;
        if ('productId' in data) refPatch.productId = data.productId;

        setMessages((prev) => {
          const hasOtherWithMessageId = Boolean(
            data.messageId &&
              prev.some(
                (m) =>
                  m.messageId === data.messageId && m.tempId !== data.tempId,
              ),
          );
          if (hasOtherWithMessageId) {
            return prev
              .filter((m) => m.tempId !== data.tempId)
              .map((m) =>
                m.messageId === data.messageId
                  ? { ...m, ...refPatch, status: 'sent' }
                  : m,
              );
          }
          return prev.map((m) =>
            m.tempId === data.tempId
              ? {
                  ...m,
                  ...refPatch,
                  messageId: data.messageId ?? m.messageId,
                  date: data.date ?? m.date,
                  status: 'sent',
                }
              : m,
          );
        });
        return;
      }

      if (data.tempId) {
        setMessages((prev) =>
          prev.map((m) =>
            m.tempId === data.tempId ? { ...m, status: 'error' } : m,
          ),
        );
      }

      if (data.error === 'closed_session') {
        console.warn('Session closed error');
        setCurrentSession((prev) =>
          prev ? { ...prev, status: 'CLOSED' } : undefined,
        );
      } else if (data.error === 'wrong_session') {
        console.warn('Not a participant error');
        setCurrentSession(undefined);
      }
    });

    const unsubscribeHistory = subscribe('history', (data) => {
      const activeSession = sessionRef.current;
      if (activeSession && data.sessionId === activeSession.id) {
        const incomingMessages: ChatMessage[] = data.messages.map(
          (msg: any) => ({
            ...msg,
            type: 'message',
            messageId: msg.messageId ?? msg.id,
            status: 'sent',
          }),
        );

        incomingMessages.forEach((msg) => {
          if (msg.tempId) {
            clearSendTimer(msg.tempId);
          }
        });

        const pageLength = incomingMessages.length;
        const isOlderPage =
          'cursorId' in data ? data.cursorId != null : pendingOlderRef.current;

        const incomingByTempId = new Map<string, ChatMessage>();
        const incomingByMessageId = new Map<string, ChatMessage>();
        incomingMessages.forEach((msg) => {
          if (msg.tempId) {
            incomingByTempId.set(msg.tempId, msg);
          }
          if (msg.messageId) {
            incomingByMessageId.set(msg.messageId, msg);
          }
        });

        const prevServerMessages = messagesRef.current.filter((m) =>
          Boolean(m.messageId),
        );
        const hadServerMessages = prevServerMessages.length > 0;
        const hadHistory = historyStatusRef.current === 'ready';
        const hasGap =
          !isOlderPage &&
          hadHistory &&
          pageLength >= CHAT_MESSAGES_PAGE_SIZE &&
          hadServerMessages &&
          !prevServerMessages.some(
            (m) => m.messageId != null && incomingByMessageId.has(m.messageId),
          );

        if (isOlderPage) {
          resetLoadOlder();
          updateHasOlder(pageLength >= CHAT_MESSAGES_PAGE_SIZE);
        } else {
          clearPendingHistory();
          updateHistoryStatus('ready');
          if (hasGap) {
            updateHasOlder(true);
          } else if (!hadHistory || !hadServerMessages) {
            updateHasOlder(pageLength >= CHAT_MESSAGES_PAGE_SIZE);
          }
        }

        setMessages((prev) => {
          const matchedIncomingIds = new Set<string>();
          const seenMessageIds = new Set<string>();
          const updatedPrev: ChatMessage[] = [];
          const basePrev = hasGap ? prev.filter((m) => !m.messageId) : prev;

          basePrev.forEach((m) => {
            const matchedByTempId = m.tempId
              ? incomingByTempId.get(m.tempId)
              : undefined;
            if (matchedByTempId) {
              if (matchedByTempId.messageId) {
                matchedIncomingIds.add(matchedByTempId.messageId);
                if (seenMessageIds.has(matchedByTempId.messageId)) {
                  return;
                }
                seenMessageIds.add(matchedByTempId.messageId);
              }
              updatedPrev.push({
                ...m,
                ...matchedByTempId,
                messageId: matchedByTempId.messageId,
                date:
                  matchedByTempId.date ?? matchedByTempId.createdAt ?? m.date,
                reactions: matchedByTempId.reactions,
                status: 'sent',
              });
              return;
            }
            const matchedByMessageId =
              m.type === 'message' && m.messageId
                ? incomingByMessageId.get(m.messageId)
                : undefined;
            if (matchedByMessageId) {
              if (m.messageId && seenMessageIds.has(m.messageId)) return;
              if (m.messageId) {
                seenMessageIds.add(m.messageId);
                matchedIncomingIds.add(m.messageId);
              }
              updatedPrev.push({
                ...m,
                ...matchedByMessageId,
                messageId: matchedByMessageId.messageId,
                date:
                  matchedByMessageId.date ??
                  matchedByMessageId.createdAt ??
                  m.date,
                reactions: matchedByMessageId.reactions,
                status: 'sent',
              });
              return;
            }
            if (m.type === 'message' && m.messageId) {
              if (seenMessageIds.has(m.messageId)) return;
              seenMessageIds.add(m.messageId);
            }
            updatedPrev.push(m);
          });

          const uniqueNewMessages = incomingMessages.filter((msg) => {
            if (
              msg.messageId &&
              (seenMessageIds.has(msg.messageId) ||
                matchedIncomingIds.has(msg.messageId))
            ) {
              return false;
            }
            if (msg.messageId) {
              seenMessageIds.add(msg.messageId);
            }
            return true;
          });

          const getTime = (msg: ChatMessage) => {
            const raw = msg.date || msg.createdAt || msg.timestamp;
            return raw ? new Date(raw).getTime() : 0;
          };

          const combined = isOlderPage
            ? [...uniqueNewMessages, ...updatedPrev]
            : [...updatedPrev, ...uniqueNewMessages];

          const next = combined.sort((a, b) => getTime(a) - getTime(b));
          messagesRef.current = next;
          return next;
        });
      }
    });

    const unsubscribeMessage = subscribe('message', (data) => {
      if (data.tempId && removeUnsentByTempId(data.tempId)) {
        clearSendTimer(data.tempId);
      }

      const activeSession = sessionRef.current;
      if (activeSession && data.sessionId === activeSession.id) {
        if (data.tempId) {
          clearSendTimer(data.tempId);
        }
        setMessages((prev) => {
          if (
            data.messageId &&
            prev.some(
              (m) => m.type === 'message' && m.messageId === data.messageId,
            )
          ) {
            return prev;
          }
          if (
            data.tempId &&
            prev.some((m) => m.type === 'message' && m.tempId === data.tempId)
          ) {
            return prev.map((m) =>
              m.tempId === data.tempId
                ? {
                    ...m,
                    ...data,
                    messageId: data.messageId ?? m.messageId,
                    status: 'sent',
                  }
                : m,
            );
          }
          return [...prev, data];
        });
      }

      // Keep the sidebar list and awaiting-reply badges live without refetching.
      const currentSessions = sessionsRef.current;
      if (currentSessions.some((s) => s.id === data.sessionId)) {
        const nextSessions = applyMessageToSessions(currentSessions, data);
        if (nextSessions !== currentSessions) {
          sessionsRef.current = nextSessions;
          setSessions(nextSessions);
        }
      } else {
        // Staff can open a chat from an order, so customers may get one too.
        loadSessions();
      }
    });

    const unsubscribeSeen = subscribe('messages_seen', (data) => {
      if (sessionRef.current?.id !== data.sessionId) return;
      const seen = new Set<string>(data.messageIds ?? []);
      setMessages((prev) =>
        prev.map((m) =>
          m.messageId && seen.has(m.messageId) ? { ...m, isRead: true } : m,
        ),
      );
    });

    const unsubscribeReactions = subscribe('reactions', (data) => {
      if (sessionRef.current?.id !== data.sessionId) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.messageId === data.messageId
            ? { ...m, reactions: data.reactions }
            : m,
        ),
      );
    });

    const unsubscribeSessionUpdate = subscribe('session_update', (data) => {
      const activeSession = sessionRef.current;

      if (activeSession?.id === data.sessionId) {
        setCurrentSession((prev) =>
          prev ? { ...prev, status: data.status } : undefined,
        );
      }

      loadSessions();
    });

    // The server only relays to open sockets, so anything sent while we were
    // disconnected is in the DB but was never pushed to us, including the
    // session being closed. Reconcile the open session against a fresh list
    // first (customers only get PENDING/ACTIVE back, so a missing session was
    // closed), then refetch the latest page; the history handler dedupes.
    if (needsResyncRef.current) {
      needsResyncRef.current = false;
      const activeSession = sessionRef.current;
      loadSessions().then((freshSessions) => {
        if (!activeSession) return;
        if (sessionRef.current?.id !== activeSession.id) return;
        // Without a fresh list the status can't be checked, but the messages
        // missed while offline still need fetching
        if (!freshSessions) {
          requestHistory(activeSession.id, {
            type: 'get_messages',
            sessionId: activeSession.id,
          });
          return;
        }
        const status =
          freshSessions.find((s) => s.id === activeSession.id)?.status ??
          'CLOSED';
        if (status !== sessionRef.current.status) {
          setCurrentSession((prev) =>
            prev?.id === activeSession.id ? { ...prev, status } : prev,
          );
        }
        if (status === 'CLOSED' && !isAdminRef.current) {
          clearPendingHistory();
          updateHistoryStatus('ready');
          return;
        }
        requestHistory(activeSession.id, {
          type: 'get_messages',
          sessionId: activeSession.id,
        });
      });
    }

    if (!wasConnectedRef.current) {
      wasConnectedRef.current = true;
      const activeSession = sessionRef.current;
      if (activeSession) {
        messagesRef.current.forEach((m) => {
          if (
            m.type === 'message' &&
            m.sessionId === activeSession.id &&
            m.status === 'sending' &&
            m.tempId
          ) {
            send(toWirePayload(m));
            startSendTimer(m.tempId);
          }
        });
      }
      unsentRef.current.forEach((list) => {
        list.forEach((m) => {
          if (m.type === 'message' && m.status === 'sending' && m.tempId) {
            send(toWirePayload(m));
            startSendTimer(m.tempId);
          }
        });
      });
    }

    hasConnectedRef.current = true;

    return () => {
      unsubscribeAck();
      unsubscribeHistory();
      unsubscribeMessage();
      unsubscribeSeen();
      unsubscribeReactions();
      unsubscribeSessionUpdate();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isConnected,
    subscribe,
    send,
    loadSessions,
    clearAllSendTimers,
    clearSendTimer,
    clearPendingHistory,
    startSendTimer,
    resetLoadOlder,
    updateHasOlder,
    updateHistoryStatus,
    requestHistory,
    findUnsentSession,
    removeUnsentByTempId,
    markUnsentError,
  ]);

  const sendMessage = useCallback(
    (
      content: string,
      refs?: {
        replyTo?: ChatReplyPreview | null;
        order?: ChatOrderRef | null;
        product?: ChatProductRef | null;
      },
    ) => {
      if (!currentSession || !user) return;

      const tempId = uuidv4();
      const now = new Date().toISOString();
      const optimisticMessage: ChatMessage = {
        type: 'message',
        tempId,
        sessionId: currentSession.id,
        senderId: user.id,
        senderRole: user.grade,
        content,
        timestamp: now,
        date: now,
        status: 'sending',
        ...(refs?.replyTo
          ? { replyTo: refs.replyTo, replyToId: refs.replyTo.messageId }
          : {}),
        ...(refs?.order ? { order: refs.order, orderId: refs.order.id } : {}),
        ...(refs?.product
          ? { product: refs.product, productId: refs.product.id }
          : {}),
      };

      messagesRef.current = [...messagesRef.current, optimisticMessage];
      setMessages((prev) => [...prev, optimisticMessage]);

      if (isConnected) {
        send(toWirePayload(optimisticMessage));
        startSendTimer(tempId);
      }
    },
    [isConnected, currentSession, user, send, startSendTimer],
  );

  const retryMessage = useCallback(
    (tempId: string) => {
      const target = messagesRef.current.find(
        (m) => m.tempId === tempId && m.status === 'error',
      );
      if (!target) return;

      messagesRef.current = messagesRef.current.map((m) =>
        m.tempId === tempId ? { ...m, status: 'sending' } : m,
      );
      setMessages((prev) =>
        prev.map((m) =>
          m.tempId === tempId ? { ...m, status: 'sending' } : m,
        ),
      );

      if (isConnected) {
        send(toWirePayload(target));
        startSendTimer(tempId);
      }
    },
    [isConnected, send, startSendTimer],
  );

  const loadOlder = useCallback(() => {
    const activeSession = sessionRef.current;
    if (
      !isConnected ||
      !activeSession ||
      !hasOlder ||
      pendingOlderRef.current
    ) {
      return;
    }

    const oldestWithId = messagesRef.current.find((m) => Boolean(m.messageId));
    if (!oldestWithId?.messageId) return;

    pendingOlderRef.current = true;
    setIsLoadingOlder(true);
    if (loadOlderTimerRef.current !== null) {
      clearTimeout(loadOlderTimerRef.current);
    }
    loadOlderTimerRef.current = setTimeout(() => {
      resetLoadOlder();
    }, CHAT_LOAD_OLDER_TIMEOUT_MS);
    send({
      type: 'get_messages',
      sessionId: activeSession.id,
      cursorId: oldestWithId.messageId,
    });
  }, [isConnected, hasOlder, send, resetLoadOlder]);

  const joinSession = useCallback(
    async (sessionId: string, known?: ChatSession) => {
      // Read through a ref: callers often join right after awaiting
      // loadSessions(), before a re-render has refreshed this closure.
      const fromList = sessionsRef.current.find((s) => s.id === sessionId);
      const wasInList = Boolean(fromList);
      let session = fromList ?? (known?.id === sessionId ? known : undefined);
      let loadedFresh = false;

      if (!session) {
        const freshSessions = await loadSessions();
        loadedFresh = true;
        if (freshSessions) {
          session = freshSessions.find((s) => s.id === sessionId);
        }
      }

      if (!session && isAdminRef.current) {
        try {
          const res = await fetch(
            `${BASE_URL}/api/chat/session?id=${encodeURIComponent(sessionId)}`,
            {
              method: 'GET',
              headers: { Authorization: `Bearer ${accessToken}` },
            },
          );
          if (res.ok !== false) {
            const data = await res.json();
            if (data.success && Array.isArray(data.data)) {
              session = data.data.find((s: ChatSession) => s.id === sessionId);
            }
          }
        } catch (err) {
          console.error(err);
        }
      }

      if (!session) {
        console.warn('Session not found:', sessionId);
        return false;
      }

      if (
        pendingHistoryRef.current &&
        pendingHistoryRef.current.sessionId !== sessionId
      ) {
        clearPendingHistory();
      }
      resetLoadOlder();
      const hasCached = stashAndRestoreUnsent(sessionId);

      sessionRef.current = session;
      setCurrentSession(session);
      updateHistoryStatus(hasCached ? 'ready' : 'loading');

      if (isConnected) {
        await loadMessages(sessionId);
      }

      if (!isAdminRef.current) {
        loadSessions();
      } else if (!wasInList && !loadedFresh && session.status !== 'CLOSED') {
        loadSessions();
      }
      return true;
    },
    [
      accessToken,
      clearPendingHistory,
      isConnected,
      loadMessages,
      loadSessions,
      resetLoadOlder,
      stashAndRestoreUnsent,
      updateHistoryStatus,
    ],
  );

  const createSession = useCallback(async () => {
    try {
      const res = await fetch(`${BASE_URL}/api/chat/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
      });
      const data = await res.json();
      const isExisting = res.status === 409 && Boolean(data.data?.id);
      // 409 carries the open chat, e.g. one staff just started from an order.
      if (data.success || isExisting) {
        clearPendingHistory();
        resetLoadOlder();
        const hasCached = stashAndRestoreUnsent(data.data.id);
        const nextSessions = [
          data.data,
          ...sessionsRef.current.filter(
            (existing) => existing.id !== data.data.id,
          ),
        ];
        sessionsRef.current = nextSessions;
        setSessions(nextSessions);
        sessionRef.current = data.data;
        setCurrentSession(data.data);
        updateHistoryStatus(!isExisting || hasCached ? 'ready' : 'loading');
        if (isExisting && isConnected) {
          await loadMessages(data.data.id);
        }
        return data.data;
      }

      console.error('Failed to create session:', data.message);
      return null;
    } catch (err) {
      console.error(err);
      return null;
    }
  }, [
    accessToken,
    clearPendingHistory,
    isConnected,
    loadMessages,
    resetLoadOlder,
    stashAndRestoreUnsent,
    updateHistoryStatus,
  ]);

  const endSession = useCallback(
    async (sessionId: string) => {
      try {
        const res = await fetch(`${BASE_URL}/api/chat/session`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ sessionId, chatStatus: 'CLOSED' }),
        });
        const data = await res.json();

        if (data.success) {
          if (isConnected) {
            send({
              type: 'session_update',
              sessionId,
              status: 'CLOSED',
            });
          }

          if (currentSession?.id === sessionId) {
            const isAdmin = user && isStaffGrade(user.grade);

            if (isAdmin) {
              setCurrentSession(undefined);
            } else {
              setCurrentSession((prev) =>
                prev ? { ...prev, status: 'CLOSED' } : undefined,
              );
            }
          }

          loadSessions();
        }
      } catch (err) {
        console.error(err);
      }
    },
    [accessToken, currentSession, user, loadSessions, isConnected, send],
  );

  const markSessionAnswered = useCallback(
    async (sessionId: string) => {
      const target = sessionsRef.current.find((s) => s.id === sessionId);
      const messageId = target ? unansweredMessageId(target) : undefined;
      if (!messageId) return;

      try {
        const res = await fetch(`${BASE_URL}/api/chat/message`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ messageId, isRead: true }),
        });
        const data = await res.json();

        if (data.success) {
          const patch = (list: ChatSession[]) =>
            list.map((s) => {
              if (s.id !== sessionId) return s;
              const last = s.messages?.[0];
              if (!last || (last.messageId ?? last.id) !== messageId) return s;
              return {
                ...s,
                messages: [{ ...last, isRead: true }, ...s.messages!.slice(1)],
              };
            });
          sessionsRef.current = patch(sessionsRef.current);
          setSessions(patch);

          const current = sessionsRef.current.find((s) => s.id === sessionId);
          if (isConnected && current) {
            send({
              type: 'session_update',
              sessionId,
              status: current.status,
            });
          }
        } else {
          console.error('Failed to mark session answered:', data.message);
        }
      } catch (err) {
        console.error(err);
      }
    },
    [accessToken, isConnected, send],
  );

  const reactToMessage = useCallback(
    (messageId: string, emoji: string | null) => {
      const myId = user?.id;
      if (!isConnected || !myId) return;
      send({ type: 'react', messageId, emoji });
      // Shown at once; the server's list replaces it when it arrives.
      setMessages((prev) =>
        prev.map((m) => {
          if (m.messageId !== messageId) return m;
          const others = (m.reactions ?? []).filter((r) => r.userId !== myId);
          return {
            ...m,
            reactions: emoji
              ? [...others, { userId: myId, emoji, name: user?.name }]
              : others,
          };
        }),
      );
    },
    [isConnected, send, user?.id, user?.name],
  );

  const contextValue = useMemo(
    () => ({
      isConnected,
      onlineUserIds,
      isSupportOnline,
      messages,
      sessions,
      currentSession,
      hasOlder,
      isLoadingOlder,
      historyStatus,
      sendMessage,
      retryMessage,
      reactToMessage,
      loadOlder,
      joinSession,
      loadMessages,
      loadSessions,
      createSession,
      endSession,
      markSessionAnswered,
      setSessions,
      setCurrentSession,
      setMessages,
      isChatPopupOpen,
      chatPopupSessionId,
      openChatPopup,
      closeChatPopup,
    }),
    [
      isConnected,
      onlineUserIds,
      isSupportOnline,
      messages,
      sessions,
      currentSession,
      hasOlder,
      isLoadingOlder,
      historyStatus,
      sendMessage,
      retryMessage,
      reactToMessage,
      loadOlder,
      joinSession,
      loadMessages,
      loadSessions,
      createSession,
      endSession,
      markSessionAnswered,
      isChatPopupOpen,
      chatPopupSessionId,
      openChatPopup,
      closeChatPopup,
    ],
  );

  return (
    <ChatContext.Provider value={contextValue}>{children}</ChatContext.Provider>
  );
};
