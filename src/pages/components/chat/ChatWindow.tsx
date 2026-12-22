import { isStaffGrade } from '@/lib/roles';
import ChatBubble from '@/pages/components/chat/ChatBubble';
import ChatInput from '@/pages/components/chat/ChatInput';
import ChatWelcomeBanner from '@/pages/components/chat/ChatWelcomeBanner';
import { useNotificationPrompt } from '@/pages/components/NotificationPrompt';
import { useChatContext } from '@/pages/lib/ChatContext';
import { buildChatRows, ChatRow } from '@/pages/lib/chatFormat';
import {
  AT_BOTTOM_PX,
  decideScroll,
  LOAD_OLDER_PX,
} from '@/pages/lib/chatScroll';
import { usePlatform } from '@/pages/lib/PlatformContext';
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
} from '@mui/material';
import { ArrowDown } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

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

const ChatWindow = ({ onStartNew }: { onStartNew?: () => void }) => {
  const {
    messages,
    sendMessage,
    retryMessage,
    loadOlder,
    hasOlder,
    isLoadingOlder,
    currentSession,
  } = useChatContext();
  const { user } = useUserContext();
  const { promptNotifications } = useNotificationPrompt();
  const hasSentRef = useRef(false);
  const promptOnLeaveRef = useRef(promptNotifications);
  promptOnLeaveRef.current = promptNotifications;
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

  const isSessionClosed = currentSession?.status === 'CLOSED';
  const isAdminView = isStaffGrade(user?.grade);
  const isSessionEmpty = messages.length === 0;

  const rows = useMemo(
    () =>
      buildChatRows(messages, {
        myId: user?.id,
        isAdminView,
        now: new Date(),
        locale,
        labels: {
          today: t('chatToday'),
          yesterday: t('chatYesterday'),
        },
      }),
    [messages, user?.id, isAdminView, locale, t],
  );

  useEffect(
    () => () => {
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

    if (container) {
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
  }, [rows, currentSession?.id]);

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

            {isSessionEmpty &&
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
        <ChatInput
          onSendMessage={(content) => {
            sendMessage(content);
            if (!isAdminView) hasSentRef.current = true;
          }}
          disabled={!currentSession}
        />
      )}
    </Box>
  );
};

export default ChatWindow;
