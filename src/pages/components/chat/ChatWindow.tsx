import { isHelperGrade, isStaffGrade } from '@/lib/roles';
import { isStaffDmSession, isStaffOnlySession } from '@/lib/staffDirectChat';
import { isStaffGroupSession } from '@/lib/staffGroupChat';
import { forwardedFromSessionId } from '@/lib/forwardedMessage';
import { usePinnedMessage } from '@/pages/lib/hooks/usePinnedMessage';
import ChatPinnedBanner from '@/pages/components/chat/ChatPinnedBanner';
import ChatRatingCard from '@/pages/components/chat/ChatRatingCard';
import ChatForwardDialog from '@/pages/components/chat/ChatForwardDialog';
import { useSendTyping } from '@/pages/lib/hooks/useChatTyping';
import { useStaffMembers } from '@/pages/lib/hooks/useStaffMembers';
import { chatPath } from '@/lib/chatLinks';
import ChatBubble from '@/pages/components/chat/ChatBubble';
import ChatInput from '@/pages/components/chat/ChatInput';
import ChatMentionPicker from '@/pages/components/chat/ChatMentionPicker';
import ChatWelcomeBanner from '@/pages/components/chat/ChatWelcomeBanner';
import { useNotificationPrompt } from '@/pages/components/NotificationPrompt';
import { useChatContext } from '@/pages/lib/ChatContext';
import { getChatDraft, setChatDraft } from '@/pages/lib/chatDrafts';
import {
  subscribePendingChatText,
  takePendingChatText,
} from '@/pages/lib/pendingChatText';
import { buildChatRows, ChatRow } from '@/pages/lib/chatFormat';
import {
  AT_BOTTOM_PX,
  decideScroll,
  LOAD_OLDER_PX,
} from '@/pages/lib/chatScroll';
import { usePlatform } from '@/pages/lib/PlatformContext';
import type {
  ChatMessage,
  ChatOrderRef,
  ChatProductRef,
  ChatReplyPreview,
  ProtectedUser,
} from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { chatClasses } from '@/styles/classMaps/components/chat';
import {
  chatComposerBar,
  chatMeta,
  chatWallpaperBg,
  hairline,
  ink,
  navy,
} from '@/styles/theme';
import {
  Box,
  Button,
  CircularProgress,
  IconButton,
  Typography,
  Snackbar,
} from '@mui/material';
import { ArrowDown } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ForwardedRef,
} from 'react';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const REPLY_PREVIEW_MAX_LEN = 200;
const JUMP_HIGHLIGHT_MS = 1500;
const MAX_JUMP_PAGES = 10;

const scrollToBottom = (
  container: HTMLDivElement,
  behavior: 'auto' | 'smooth',
) => {
  if (behavior === 'smooth' && typeof container.scrollTo === 'function') {
    container.scrollTo({
      top: container.scrollHeight,
      behavior: 'smooth',
    });
  } else {
    container.scrollTop = container.scrollHeight;
  }
};

const findMessageElement = (
  container: HTMLDivElement,
  messageId: string,
): HTMLElement | null => {
  const nodes = container.querySelectorAll<HTMLElement>('[data-message-id]');
  for (let i = 0; i < nodes.length; i += 1) {
    if (nodes[i].getAttribute('data-message-id') === messageId) {
      return nodes[i];
    }
  }
  return null;
};

function resolveReplyAuthor(
  reply: ChatReplyPreview,
  opts: {
    myId?: string;
    isAdminView: boolean;
    sessionUsers?: ProtectedUser[];
    labels: {
      you: string;
      guest: string;
      customerSupport: string;
    };
  },
): string {
  if (opts.myId && reply.senderId === opts.myId) {
    return opts.labels.you;
  }
  if (reply.senderRole === 'FREE') {
    if (opts.isAdminView) {
      const customer =
        opts.sessionUsers?.find((u) => u.id === reply.senderId) ??
        opts.sessionUsers?.find((u) => u.grade === 'FREE');
      const customerName = customer?.name?.trim();
      return customerName || opts.labels.guest;
    }
    return opts.labels.guest;
  }
  if (!opts.isAdminView) {
    return opts.labels.customerSupport;
  }
  return reply.senderName?.trim() || opts.labels.customerSupport;
}

function getOrderHref(
  orderId: string | undefined,
  isAdminView: boolean,
): string | undefined {
  if (!orderId) return undefined;
  return isAdminView ? `/admin/orders/${orderId}` : `/orders/${orderId}`;
}

function forwardedHref(message: ChatMessage): string | undefined {
  const sourceId = forwardedFromSessionId(message);
  return sourceId ? chatPath(sourceId, true) : undefined;
}

function getProductHref(slug: string | undefined): string | undefined {
  if (!slug) return undefined;
  return `/product/${slug}`;
}

export interface ChatWindowHandle {
  attachOrder(order: ChatOrderRef): void;
  attachProduct(product: ChatProductRef): void;
}

const ChatWindowInner = (
  { onStartNew }: { onStartNew?: () => void },
  ref: ForwardedRef<ChatWindowHandle>,
) => {
  const {
    isConnected,
    messages,
    sendMessage,
    retryMessage,
    reactToMessage,
    loadOlder,
    loadMessages,
    hasOlder,
    isLoadingOlder,
    historyStatus = 'ready',
    currentSession,
  } = useChatContext();
  const { user } = useUserContext();
  const { promptNotifications } = useNotificationPrompt();
  const hasSentRef = useRef(false);
  const promptOnLeaveRef = useRef(promptNotifications);
  promptOnLeaveRef.current = promptNotifications;
  const loadOlderRef = useRef(loadOlder);
  loadOlderRef.current = loadOlder;
  const platform = usePlatform();
  const t = useTranslations();
  const locale = useLocale();
  const scrollRef = useRef<HTMLDivElement>(null);

  const prevSessionIdRef = useRef<string | undefined>(currentSession?.id);
  const prevScrollMetaRef = useRef<{
    firstKey?: string;
    lastKey?: string;
    count: number;
  }>({ count: 0 });
  const isAtBottomRef = useRef(true);
  const distFromBottomRef = useRef(0);
  const [newCount, setNewCount] = useState(0);

  const [replyDraft, setReplyDraft] = useState<ChatReplyPreview | null>(null);
  const [orderDraft, setOrderDraft] = useState<ChatOrderRef | null>(null);
  const [productDraft, setProductDraft] = useState<ChatProductRef | null>(null);
  const [mentionPickerOpen, setMentionPickerOpen] = useState(false);
  const [forwarding, setForwarding] = useState<ChatMessage | null>(null);
  const [forwardedOpen, setForwardedOpen] = useState(false);
  const [draftSessionId, setDraftSessionId] = useState<string | undefined>(
    currentSession?.id,
  );
  const [inputVersion, setInputVersion] = useState(0);

  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpSearchRef = useRef<{
    targetId: string;
    pagesRequested: number;
    sessionId?: string;
  } | null>(null);

  // Reset drafts and picker state synchronously when switching sessions so
  // nothing from the previous session can ever be sent to the new one.
  if (draftSessionId !== currentSession?.id) {
    setDraftSessionId(currentSession?.id);
    setReplyDraft(null);
    setOrderDraft(null);
    setProductDraft(null);
    setMentionPickerOpen(false);
    setForwarding(null);
  }

  const isSessionClosed = currentSession?.status === 'CLOSED';
  const isAdminView = isStaffGrade(user?.grade);
  const isStaffGroup = isStaffGroupSession(currentSession?.id);
  const isStaffOnly = isStaffOnlySession(currentSession?.id);
  const staffMembers = useStaffMembers(isStaffGroup);
  const { pinned, pin } = usePinnedMessage(currentSession?.id);
  const sendTyping = useSendTyping(currentSession?.id);
  const canForward = isAdminView && !isStaffOnly;
  const isSessionEmpty = messages.length === 0;
  const hasServerMessages = messages.some((m) => Boolean(m.messageId));
  const showHistoryLoading =
    !hasServerMessages &&
    (historyStatus === 'loading' ||
      (historyStatus === 'idle' && !isSessionClosed));
  const showHistoryFailed = !hasServerMessages && historyStatus === 'failed';
  const initialDraft = useMemo(
    () => getChatDraft(user?.id, currentSession?.id),
    [user?.id, currentSession?.id],
  );
  const sessionDraftKey = `${user?.id ?? ''}:${currentSession?.id ?? ''}`;
  const liveDraftRef = useRef<{ key: string; text: string }>({
    key: sessionDraftKey,
    text: initialDraft,
  });
  if (liveDraftRef.current.key !== sessionDraftKey) {
    liveDraftRef.current = { key: sessionDraftKey, text: initialDraft };
  }
  const handleDraftChange = useCallback(
    (text: string) => {
      liveDraftRef.current = {
        key: `${user?.id ?? ''}:${currentSession?.id ?? ''}`,
        text,
      };
      setChatDraft(user?.id, currentSession?.id, text);
    },
    [user?.id, currentSession?.id],
  );
  useEffect(() => {
    const sessionId = currentSession?.id;
    const userId = user?.id;
    if (
      !sessionId ||
      !userId ||
      isSessionClosed ||
      isAdminView ||
      isHelperGrade(user?.grade) ||
      isStaffOnly
    ) {
      return undefined;
    }

    const applyPending = () => {
      const pending = takePendingChatText(userId);
      if (!pending) return;
      const existing = liveDraftRef.current.text;
      const next =
        existing.trim().length > 0 ? `${existing}\n${pending}` : pending;
      liveDraftRef.current = {
        key: `${userId}:${sessionId}`,
        text: next,
      };
      setChatDraft(userId, sessionId, next);
      setInputVersion((v) => v + 1);
    };

    applyPending();
    return subscribePendingChatText(applyPending);
  }, [
    currentSession?.id,
    isSessionClosed,
    isAdminView,
    isStaffOnly,
    user?.grade,
    user?.id,
  ]);
  const isCurrentSessionDraft = draftSessionId === currentSession?.id;
  const activeReplyDraft =
    isCurrentSessionDraft && !isSessionClosed ? replyDraft : null;
  const activeOrderDraft =
    isCurrentSessionDraft && !isSessionClosed ? orderDraft : null;
  const activeProductDraft =
    isCurrentSessionDraft && !isSessionClosed ? productDraft : null;
  const activePickerOpen =
    isCurrentSessionDraft && !isSessionClosed && mentionPickerOpen;

  const mentionPeople = useMemo(
    () => staffMembers.filter((member) => member.id !== user?.id),
    [staffMembers, user?.id],
  );

  const authorLabels = useMemo(
    () => ({
      you: t('chatYou'),
      guest: t('chatGuest'),
      customerSupport: t('chatCustomerSupport'),
    }),
    [t],
  );

  const replyDraftForInput = useMemo(() => {
    if (!activeReplyDraft) return null;
    return {
      author: resolveReplyAuthor(activeReplyDraft, {
        myId: user?.id,
        isAdminView,
        sessionUsers: currentSession?.users,
        labels: authorLabels,
      }),
      content: activeReplyDraft.content,
    };
  }, [
    activeReplyDraft,
    user?.id,
    isAdminView,
    currentSession?.users,
    authorLabels,
  ]);

  const rows = useMemo(
    () =>
      buildChatRows(messages, {
        myId: user?.id,
        isAdminView,
        isStaffGroup: isStaffOnly,
        isDirect: isStaffDmSession(currentSession?.id),
        now: new Date(),
        locale,
        labels: {
          today: t('chatToday'),
          yesterday: t('chatYesterday'),
        },
      }),
    [
      messages,
      user?.id,
      isAdminView,
      isStaffOnly,
      currentSession?.id,
      locale,
      t,
    ],
  );

  const clearHighlight = useCallback(() => {
    if (highlightTimerRef.current !== null) {
      clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    setHighlightedId(null);
  }, []);

  const triggerHighlight = useCallback((messageId: string) => {
    if (highlightTimerRef.current !== null) {
      clearTimeout(highlightTimerRef.current);
    }
    setHighlightedId(messageId);
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedId(null);
    }, JUMP_HIGHLIGHT_MS);
  }, []);

  const scrollMessageToCenter = useCallback(
    (container: HTMLDivElement, targetEl: HTMLElement) => {
      const containerRect = container.getBoundingClientRect();
      const targetRect = targetEl.getBoundingClientRect();
      const targetHeight = targetRect.height || targetEl.offsetHeight;
      const targetTopInContainer =
        targetRect.top - containerRect.top + container.scrollTop;
      const rawScrollTop =
        targetTopInContainer - (container.clientHeight - targetHeight) / 2;
      const maxScrollTop = Math.max(
        0,
        container.scrollHeight - container.clientHeight,
      );
      const nextScrollTop =
        maxScrollTop > 0
          ? Math.min(Math.max(0, rawScrollTop), maxScrollTop)
          : Math.max(0, rawScrollTop);

      if (typeof container.scrollTo === 'function') {
        container.scrollTo({ top: nextScrollTop, behavior: 'smooth' });
      } else {
        container.scrollTop = nextScrollTop;
      }

      const distanceFromBottom =
        container.scrollHeight - nextScrollTop - container.clientHeight;
      isAtBottomRef.current = distanceFromBottom <= AT_BOTTOM_PX;
      distFromBottomRef.current = container.scrollHeight - nextScrollTop;
    },
    [],
  );

  useEffect(
    () => () => {
      if (highlightTimerRef.current !== null) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
      jumpSearchRef.current = null;
      if (hasSentRef.current) promptOnLeaveRef.current('chat');
    },
    [],
  );

  useIsomorphicLayoutEffect(() => {
    const container = scrollRef.current;

    if (prevSessionIdRef.current !== currentSession?.id) {
      prevSessionIdRef.current = currentSession?.id;
      prevScrollMetaRef.current = { count: 0 };
      isAtBottomRef.current = true;
      distFromBottomRef.current = 0;
      setNewCount(0);
      jumpSearchRef.current = null;
      clearHighlight();
    }

    const messageRows = rows.filter(
      (r): r is Extract<ChatRow, { kind: 'message' }> => r.kind === 'message',
    );
    const nextMeta = {
      firstKey: messageRows[0]?.key,
      lastKey: messageRows[messageRows.length - 1]?.key,
      count: messageRows.length,
      lastIsMine: messageRows[messageRows.length - 1]?.isMe ?? false,
    };

    const prevMeta = prevScrollMetaRef.current;
    const action = decideScroll(prevMeta, nextMeta, isAtBottomRef.current);

    let jumpedToTarget = false;
    const pendingJump = jumpSearchRef.current;
    if (
      container &&
      pendingJump &&
      pendingJump.sessionId === currentSession?.id
    ) {
      const targetEl = findMessageElement(container, pendingJump.targetId);
      if (targetEl) {
        jumpSearchRef.current = null;
        scrollMessageToCenter(container, targetEl);
        triggerHighlight(pendingJump.targetId);
        jumpedToTarget = true;
      }
    }

    if (container && !jumpedToTarget) {
      if (action === 'jump-bottom') {
        scrollToBottom(container, 'auto');
        isAtBottomRef.current = true;
        setNewCount(0);
      } else if (action === 'smooth-bottom') {
        scrollToBottom(container, 'smooth');
        isAtBottomRef.current = true;
        setNewCount(0);
      } else if (action === 'preserve') {
        container.scrollTop =
          container.scrollHeight - distFromBottomRef.current;
      } else if (action === 'pill') {
        if (prevMeta.firstKey && nextMeta.firstKey !== prevMeta.firstKey) {
          container.scrollTop =
            container.scrollHeight - distFromBottomRef.current;
        }
        const prevLastIdx = prevMeta.lastKey
          ? messageRows.findIndex((r) => r.key === prevMeta.lastKey)
          : -1;
        const addedAtEnd =
          prevLastIdx >= 0 ? messageRows.length - 1 - prevLastIdx : 1;
        setNewCount((c) => c + Math.max(1, addedAtEnd));
      }
      distFromBottomRef.current = container.scrollHeight - container.scrollTop;
    }

    prevScrollMetaRef.current = {
      firstKey: nextMeta.firstKey,
      lastKey: nextMeta.lastKey,
      count: nextMeta.count,
    };
  }, [
    rows,
    currentSession?.id,
    clearHighlight,
    scrollMessageToCenter,
    triggerHighlight,
  ]);

  // Continue fetching older pages while searching for a quoted message that
  // hasn't arrived yet. Drop any pending search if the socket disconnects.
  useEffect(() => {
    if (!isConnected) {
      jumpSearchRef.current = null;
      return;
    }
    const search = jumpSearchRef.current;
    if (!search) return;
    if (search.sessionId !== currentSession?.id) {
      jumpSearchRef.current = null;
      return;
    }
    if (!hasOlder || search.pagesRequested >= MAX_JUMP_PAGES) {
      jumpSearchRef.current = null;
      return;
    }
    if (isLoadingOlder) return;

    search.pagesRequested += 1;
    loadOlderRef.current();
  }, [rows, hasOlder, isLoadingOlder, isConnected, currentSession?.id]);

  const handleJumpToReply = useCallback(
    (messageId: string) => {
      const container = scrollRef.current;
      if (!container) return;

      const targetEl = findMessageElement(container, messageId);
      if (targetEl) {
        jumpSearchRef.current = null;
        scrollMessageToCenter(container, targetEl);
        triggerHighlight(messageId);
        return;
      }

      if (!hasOlder || !isConnected) {
        jumpSearchRef.current = null;
        return;
      }

      jumpSearchRef.current = {
        targetId: messageId,
        pagesRequested: 0,
        sessionId: currentSession?.id,
      };
      if (!isLoadingOlder) {
        jumpSearchRef.current.pagesRequested = 1;
        loadOlderRef.current();
      }
    },
    [
      currentSession?.id,
      hasOlder,
      isConnected,
      isLoadingOlder,
      scrollMessageToCenter,
      triggerHighlight,
    ],
  );

  const handleReply = useCallback(
    (message: ChatMessage) => {
      if (!message.messageId || isSessionClosed) return;
      const preview: ChatReplyPreview = {
        messageId: message.messageId,
        senderId: message.senderId,
        senderRole: message.senderRole,
        content: message.content.slice(0, REPLY_PREVIEW_MAX_LEN),
        ...(isAdminView &&
        isStaffGrade(message.senderRole) &&
        message.senderName
          ? { senderName: message.senderName }
          : {}),
      };
      setReplyDraft(preview);
    },
    [isAdminView, isSessionClosed],
  );

  const handleSelectOrder = useCallback((order: ChatOrderRef) => {
    setOrderDraft(order);
    setProductDraft(null);
    setMentionPickerOpen(false);
  }, []);

  const handleSelectProduct = useCallback((product: ChatProductRef) => {
    setProductDraft(product);
    setOrderDraft(null);
    setMentionPickerOpen(false);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      attachOrder(order: ChatOrderRef) {
        if (!currentSession || isSessionClosed) return;
        setDraftSessionId(currentSession.id);
        handleSelectOrder(order);
      },
      attachProduct(product: ChatProductRef) {
        if (!currentSession || isSessionClosed) return;
        setDraftSessionId(currentSession.id);
        handleSelectProduct(product);
      },
    }),
    [currentSession, isSessionClosed, handleSelectOrder, handleSelectProduct],
  );

  const handleSendMessage = (content: string) => {
    if (activeReplyDraft || activeOrderDraft || activeProductDraft) {
      const refs: {
        replyTo?: ChatReplyPreview;
        order?: ChatOrderRef;
        product?: ChatProductRef;
      } = {};
      if (activeReplyDraft) refs.replyTo = activeReplyDraft;
      if (activeOrderDraft) refs.order = activeOrderDraft;
      if (activeProductDraft) refs.product = activeProductDraft;
      sendMessage(content, refs);
    } else {
      sendMessage(content);
    }
    setReplyDraft(null);
    setOrderDraft(null);
    setProductDraft(null);
    if (!isAdminView) hasSentRef.current = true;
  };

  const handleScroll = () => {
    const container = scrollRef.current;
    if (!container) return;

    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    const atBottom = distanceFromBottom <= AT_BOTTOM_PX;
    isAtBottomRef.current = atBottom;
    distFromBottomRef.current = container.scrollHeight - container.scrollTop;

    if (atBottom) {
      setNewCount(0);
    }

    if (container.scrollTop < LOAD_OLDER_PX && hasOlder && !isLoadingOlder) {
      loadOlder();
    }
  };

  const handleScrollToLatest = () => {
    const container = scrollRef.current;
    if (container) {
      scrollToBottom(container, 'smooth');
      isAtBottomRef.current = true;
      distFromBottomRef.current = container.scrollHeight - container.scrollTop;
    }
    setNewCount(0);
  };

  if (!currentSession) {
    return (
      <Box sx={{ p: 3, textAlign: 'center', color: chatMeta }}>
        <Typography sx={{ fontSize: '14px' }}>
          {t('chatNoActiveSession')}
        </Typography>
      </Box>
    );
  }

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        backgroundColor: chatWallpaperBg,
      }}
    >
      {pinned && (
        <ChatPinnedBanner
          pinned={pinned}
          onOpen={() => handleJumpToReply(pinned.messageId)}
          onUnpin={() => pin(null)}
        />
      )}

      {/* Wallpaper + Scrollable Messages Area */}
      <Box
        sx={{
          position: 'relative',
          flexGrow: 1,
          minHeight: 0,
          overflow: 'hidden',
          backgroundColor: chatWallpaperBg,
          '&::before': {
            content: '""',
            position: 'absolute',
            inset: 0,
            backgroundImage: 'url(/chat/wallpaper.webp)',
            backgroundRepeat: 'repeat',
            backgroundSize: '480px',
            mixBlendMode: 'multiply',
            opacity: 0.08,
            pointerEvents: 'none',
          },
        }}
      >
        <Box
          ref={scrollRef}
          role="log"
          aria-live="polite"
          aria-label={t('chatMessagesLabel')}
          onScroll={handleScroll}
          className={chatClasses.chatWindow.messagesArea[platform]}
          sx={{
            position: 'relative',
            zIndex: 1,
            height: '100%',
            overflowY: 'auto',
            overflowX: 'hidden',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <Box
            sx={{
              width: '100%',
              maxWidth: platform === 'web' ? 760 : '100%',
              mx: 'auto',
              display: 'flex',
              flexDirection: 'column',
              flexGrow: 1,
            }}
          >
            {isLoadingOlder && (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 1 }}>
                <CircularProgress size={20} sx={{ color: navy }} />
              </Box>
            )}

            {showHistoryLoading && (
              <Box
                sx={{
                  display: 'flex',
                  justifyContent: 'center',
                  alignItems: 'center',
                  my: 'auto',
                  py: 4,
                }}
              >
                <CircularProgress size={28} sx={{ color: navy }} />
              </Box>
            )}

            {showHistoryFailed && (
              <Box
                role="alert"
                sx={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 1,
                  my: 'auto',
                  px: 2,
                  py: 4,
                  textAlign: 'center',
                }}
              >
                <Typography sx={{ fontSize: '14px', color: chatMeta }}>
                  {t('chatHistoryLoadError')}
                </Typography>
                <Button
                  onClick={() => loadMessages(currentSession.id)}
                  sx={{
                    minHeight: '44px',
                    px: '20px',
                    borderRadius: '999px',
                    textTransform: 'none',
                    color: navy,
                  }}
                >
                  {t('tryAgain')}
                </Button>
              </Box>
            )}

            {!showHistoryLoading &&
              !showHistoryFailed &&
              isSessionEmpty &&
              (isAdminView ? (
                <Typography
                  sx={{
                    textAlign: 'center',
                    color: chatMeta,
                    mt: 4,
                    fontSize: '14px',
                  }}
                >
                  {t('chatStartConversation')}
                </Typography>
              ) : (
                <ChatWelcomeBanner />
              ))}

            {rows.map((row) =>
              row.kind === 'day' ? (
                <Box
                  key={row.key}
                  sx={{
                    position: 'sticky',
                    top: '8px',
                    zIndex: 2,
                    display: 'flex',
                    justifyContent: 'center',
                    my: '10px',
                    pointerEvents: 'none',
                  }}
                >
                  <Typography
                    sx={{
                      px: '12px',
                      py: '4px',
                      backgroundColor: 'rgba(255, 255, 255, 0.9)',
                      color: ink,
                      borderRadius: '999px',
                      fontSize: '12px',
                      fontWeight: 500,
                      boxShadow: '0 1px 3px rgba(20, 16, 60, 0.08)',
                    }}
                  >
                    {row.label}
                  </Typography>
                </Box>
              ) : (
                <ChatBubble
                  key={row.key}
                  message={row.message}
                  isMe={row.isMe}
                  outgoing={row.outgoing}
                  firstInRun={row.firstInRun}
                  showSender={row.showSender}
                  onRetry={retryMessage}
                  replyAuthor={
                    row.message.replyTo
                      ? resolveReplyAuthor(row.message.replyTo, {
                          myId: user?.id,
                          isAdminView,
                          sessionUsers: currentSession.users,
                          labels: authorLabels,
                        })
                      : undefined
                  }
                  orderHref={getOrderHref(row.message.order?.id, isAdminView)}
                  productHref={getProductHref(row.message.product?.slug)}
                  onReply={isSessionClosed ? undefined : handleReply}
                  onJumpToReply={handleJumpToReply}
                  onForward={
                    canForward && row.message.senderRole === 'FREE'
                      ? setForwarding
                      : undefined
                  }
                  onReact={isSessionClosed ? undefined : reactToMessage}
                  onPin={isStaffGroup ? pin : undefined}
                  isPinned={
                    Boolean(pinned) &&
                    pinned?.messageId === row.message.messageId
                  }
                  mentionPeople={isStaffGroup ? staffMembers : undefined}
                  myId={user?.id}
                  sourceChatHref={
                    isStaffGroup ? forwardedHref(row.message) : undefined
                  }
                  highlighted={
                    Boolean(row.message.messageId) &&
                    highlightedId === row.message.messageId
                  }
                />
              ),
            )}
          </Box>
        </Box>

        {newCount > 0 && (
          <Box
            sx={{
              position: 'absolute',
              bottom: '16px',
              right: '16px',
              zIndex: 3,
            }}
          >
            <IconButton
              aria-label={t('chatScrollToLatest')}
              onClick={handleScrollToLatest}
              sx={{
                position: 'relative',
                width: 44,
                height: 44,
                borderRadius: '50%',
                backgroundColor: navy,
                color: '#fff',
                boxShadow: '0 4px 12px rgba(20, 16, 60, 0.22)',
                '&:hover': { backgroundColor: '#1A1258' },
              }}
            >
              <ArrowDown size={20} aria-hidden="true" />
              <Box
                component="span"
                sx={{
                  position: 'absolute',
                  top: -6,
                  right: -4,
                  minWidth: 20,
                  height: 20,
                  px: '5px',
                  borderRadius: '999px',
                  backgroundColor: '#fff',
                  color: navy,
                  border: `1px solid ${hairline}`,
                  fontSize: '12px',
                  fontWeight: 700,
                  lineHeight: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {newCount}
              </Box>
            </IconButton>
          </Box>
        )}
      </Box>

      {isSessionClosed ? (
        <Box
          sx={{
            px: 2,
            py: 1.5,
            backgroundColor: chatComposerBar,
            borderTop: `1px solid ${hairline}`,
          }}
        >
          <Box
            sx={{
              width: '100%',
              maxWidth: platform === 'web' ? 760 : '100%',
              mx: 'auto',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
            }}
          >
            <Typography
              sx={{
                px: '14px',
                py: '6px',
                borderRadius: '999px',
                backgroundColor: '#fff',
                border: `1px solid ${hairline}`,
                color: chatMeta,
                fontSize: '13px',
                fontWeight: 500,
                textAlign: 'center',
              }}
            >
              {isAdminView ? t('chatReadOnlyMode') : t('chatSessionClosed')}
            </Typography>
            {isAdminView && currentSession.ratedGood != null && (
              <Typography
                align="center"
                sx={{
                  mt: '8px',
                  fontSize: '14px',
                  color: ink,
                  overflowWrap: 'anywhere',
                }}
              >
                {`${t('chatCustomerRating')}: ${currentSession.ratedGood ? '👍' : '👎'}`}
                {currentSession.ratingComment &&
                  ` “${currentSession.ratingComment}”`}
              </Typography>
            )}
            {!isAdminView && <ChatRatingCard />}
            {!isAdminView && onStartNew && (
              <Button
                variant="contained"
                onClick={onStartNew}
                sx={{
                  mt: '10px',
                  minHeight: '44px',
                  px: '20px',
                  borderRadius: '999px',
                  textTransform: 'none',
                  fontSize: '14px',
                  fontWeight: 600,
                  backgroundColor: navy,
                  color: '#fff',
                  boxShadow: 'none',
                  '&:hover': {
                    backgroundColor: '#1A1258',
                    boxShadow: 'none',
                  },
                }}
              >
                {t('chatStartNewConversation')}
              </Button>
            )}
          </Box>
        </Box>
      ) : (
        <>
          <ChatInput
            key={`input-${currentSession?.id}-${inputVersion}`}
            onSendMessage={handleSendMessage}
            disabled={!currentSession}
            initialText={liveDraftRef.current.text}
            onTextChange={handleDraftChange}
            replyDraft={replyDraftForInput}
            onCancelReply={() => setReplyDraft(null)}
            orderDraft={activeOrderDraft}
            onCancelOrder={() => setOrderDraft(null)}
            productDraft={activeProductDraft}
            onCancelProduct={() => setProductDraft(null)}
            onAttach={() => setMentionPickerOpen(true)}
            onTyping={sendTyping}
            mentionPeople={mentionPeople}
          />
          <ChatMentionPicker
            key={currentSession.id}
            open={activePickerOpen}
            onClose={() => setMentionPickerOpen(false)}
            sessionId={currentSession.id}
            searchOrders={isStaffOnly}
            onSelectOrder={handleSelectOrder}
            onSelectProduct={handleSelectProduct}
          />
        </>
      )}

      {forwarding && (
        <ChatForwardDialog
          message={forwarding}
          customerName={
            currentSession.users?.find((u) => u.id === forwarding.senderId)
              ?.name || t('chatGuest')
          }
          onClose={() => setForwarding(null)}
          onForwarded={() => {
            setForwarding(null);
            setForwardedOpen(true);
          }}
        />
      )}
      <Snackbar
        open={forwardedOpen}
        autoHideDuration={3000}
        onClose={() => setForwardedOpen(false)}
        message={t('chatForwarded')}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      />
    </Box>
  );
};

const ChatWindow = forwardRef<ChatWindowHandle, { onStartNew?: () => void }>(
  ChatWindowInner,
);
ChatWindow.displayName = 'ChatWindow';

export default ChatWindow;
