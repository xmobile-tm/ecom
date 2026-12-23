import {
  isStaffGroupSession,
  STAFF_GROUP_SESSION_ID,
} from '@/lib/staffGroupChat';
import ChatCustomerPanel from '@/pages/components/chat/ChatCustomerPanel';
import ChatGroupPanel from '@/pages/components/chat/ChatGroupPanel';
import ChatHeader, {
  HeaderIconButton,
  HeaderTextButton,
} from '@/pages/components/chat/ChatHeader';
import ChatSessionList from '@/pages/components/chat/ChatSessionList';
import ChatWindow, {
  type ChatWindowHandle,
} from '@/pages/components/chat/ChatWindow';
import { isChatUnanswered } from '@/pages/lib/adminBadges';
import { useChatContext } from '@/pages/lib/ChatContext';
import { useMarkChatRead } from '@/pages/lib/hooks/useMarkChatRead';
import { useSessionClosedNotice } from '@/pages/lib/hooks/useSessionClosedNotice';
import { useNotificationContext } from '@/pages/lib/NotificationContext';
import { ChatOrderRef, ChatProductRef, ChatSession } from '@/pages/lib/types';
import { chatWallpaperBg, hairline, muted, navy } from '@/styles/theme';
import {
  Alert,
  Box,
  Drawer,
  Snackbar,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { CheckCheck, UserRound, Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';

const CHAT_PATH = '/admin/chat';

/**
 * Staff chat: session list on the left, conversation on the right. On phones
 * the two are separate screens with a back button. All chat logic stays in
 * ChatContext; this component only wires the existing pieces together.
 */
export default function AdminChatPanel() {
  const t = useTranslations();
  const router = useRouter();
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const isXlUp = useMediaQuery(theme.breakpoints.up('xl'));
  const {
    isConnected,
    currentSession,
    setCurrentSession,
    endSession,
    markSessionAnswered,
    loadSessions,
    loadMessages,
    joinSession,
    sessions,
    messages,
  } = useChatContext();
  const { markSessionAsRead } = useNotificationContext();
  const closedNotice = useSessionClosedNotice(true);
  const isStaffGroup = isStaffGroupSession(currentSession?.id);

  const queryId = router.query.session;
  const sessionId = typeof queryId === 'string' ? queryId : undefined;
  const [unavailable, setUnavailable] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const joiningRef = useRef<string | null>(null);
  const loadedMessagesRef = useRef<string | null>(null);
  const markingAnsweredRef = useRef(false);
  const chatWindowRef = useRef<ChatWindowHandle>(null);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  // Open the conversation named in the address
  useEffect(() => {
    if (!router.isReady) return;
    if (!sessionId) {
      joiningRef.current = null;
      return;
    }
    if (currentSession?.id === sessionId || joiningRef.current === sessionId) {
      return;
    }
    if (!sessions.some((s) => s.id === sessionId)) return;
    joiningRef.current = sessionId;
    setUnavailable(false);
    joinSession(sessionId)
      .then((ok) => {
        if (!ok) {
          setUnavailable(true);
          joiningRef.current = null;
        }
      })
      .catch(() => {
        setUnavailable(true);
        joiningRef.current = null;
      });
  }, [router.isReady, sessionId, sessions, currentSession?.id, joinSession]);

  useEffect(() => {
    if (currentSession?.id) {
      markSessionAsRead(currentSession.id).catch(() => {});
    }
  }, [currentSession?.id, markSessionAsRead]);

  useMarkChatRead(isStaffGroup ? STAFF_GROUP_SESSION_ID : undefined);

  const hasServerMessages = messages.some((m) => Boolean(m.messageId));

  // Load history once the socket is up and a conversation is open
  useEffect(() => {
    if (
      isConnected &&
      currentSession?.id &&
      !hasServerMessages &&
      loadedMessagesRef.current !== currentSession.id
    ) {
      loadedMessagesRef.current = currentSession.id;
      loadMessages(currentSession.id);
    }
  }, [isConnected, currentSession?.id, hasServerMessages, loadMessages]);

  useEffect(() => {
    if (currentSession?.id !== loadedMessagesRef.current) {
      loadedMessagesRef.current = null;
    }
  }, [currentSession?.id]);

  useEffect(() => {
    setDetailsOpen(false);
  }, [currentSession?.id, isXlUp, isMdUp]);

  const handleSelect = async (session: ChatSession) => {
    try {
      const ok = await joinSession(session.id);
      if (!ok) {
        setUnavailable(true);
        return;
      }
      setUnavailable(false);
      joiningRef.current = session.id;
      router.replace(`${CHAT_PATH}?session=${session.id}`, undefined, {
        shallow: true,
      });
    } catch {
      setUnavailable(true);
    }
  };

  const handleBack = () => {
    setCurrentSession(undefined);
    joiningRef.current = null;
    router.replace(CHAT_PATH, undefined, { shallow: true });
  };

  const handleEnd = async () => {
    if (!currentSession) return;
    // eslint-disable-next-line no-alert
    if (window.confirm(t('chatConfirmEndSession'))) {
      await endSession(currentSession.id);
      handleBack();
    }
  };

  const handleMarkAnswered = async () => {
    if (!currentSession || markingAnsweredRef.current) return;
    markingAnsweredRef.current = true;
    try {
      await markSessionAnswered(currentSession.id);
    } finally {
      markingAnsweredRef.current = false;
    }
  };

  const handleAttachOrder = (order: ChatOrderRef) => {
    chatWindowRef.current?.attachOrder(order);
    setDetailsOpen(false);
  };

  const handleAttachProduct = (product: ChatProductRef) => {
    chatWindowRef.current?.attachProduct(product);
    setDetailsOpen(false);
  };

  const liveSession = currentSession
    ? sessions.find((s) => s.id === currentSession.id)
    : undefined;
  const canMarkAnswered =
    currentSession != null &&
    currentSession.status !== 'CLOSED' &&
    !isStaffGroup &&
    liveSession != null &&
    isChatUnanswered(liveSession);
  const canEnd =
    currentSession != null &&
    currentSession.status !== 'CLOSED' &&
    !isStaffGroup;
  const showList = isMdUp || !currentSession;
  const showConversation = isMdUp || !!currentSession;
  const showDetailsPanel = currentSession != null && isMdUp;
  const showInlineDetailsPanel = showDetailsPanel && isXlUp;
  const showDetailsDrawerButton = showDetailsPanel && !isXlUp;

  const detailsButtonLabel = isStaffGroup
    ? t('chatGroupMembers')
    : t('customerDetails');
  const detailsButtonIcon = isStaffGroup ? (
    <Users size={20} aria-hidden="true" />
  ) : (
    <UserRound size={20} aria-hidden="true" />
  );

  const headerActions =
    showDetailsDrawerButton || canMarkAnswered || canEnd ? (
      <>
        {showDetailsDrawerButton && (
          <HeaderIconButton
            aria-label={detailsButtonLabel}
            onClick={() => setDetailsOpen(true)}
          >
            {detailsButtonIcon}
          </HeaderIconButton>
        )}
        {canMarkAnswered &&
          (isMdUp ? (
            <HeaderTextButton onClick={handleMarkAnswered}>
              {t('chatMarkAnswered')}
            </HeaderTextButton>
          ) : (
            <HeaderIconButton
              aria-label={t('chatMarkAnswered')}
              onClick={handleMarkAnswered}
            >
              <CheckCheck size={20} aria-hidden="true" />
            </HeaderIconButton>
          ))}
        {canEnd && (
          <HeaderTextButton onClick={handleEnd}>
            {t('chatEndButton')}
          </HeaderTextButton>
        )}
      </>
    ) : undefined;

  const renderDetailsPanel = (onClose?: () => void) => {
    if (!currentSession) return null;
    if (isStaffGroup) {
      return (
        <ChatGroupPanel
          onAttachOrder={handleAttachOrder}
          onAttachProduct={handleAttachProduct}
          onClose={onClose}
        />
      );
    }
    return (
      <ChatCustomerPanel
        session={currentSession}
        onAttachOrder={handleAttachOrder}
        onClose={onClose}
      />
    );
  };

  const conversation = currentSession ? (
    <>
      <ChatHeader
        isAdmin
        onBack={isMdUp ? undefined : handleBack}
        actions={headerActions}
      />
      <Box sx={{ flexGrow: 1, minHeight: 0 }}>
        <ChatWindow ref={chatWindowRef} />
      </Box>
    </>
  ) : (
    <Box
      sx={{
        flexGrow: 1,
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        p: 3,
        backgroundColor: chatWallpaperBg,
        overflow: 'hidden',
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
      <Typography
        align="center"
        sx={{
          position: 'relative',
          zIndex: 1,
          backgroundColor: '#fff',
          borderRadius: '999px',
          px: 2,
          py: 1,
          color: muted,
          fontSize: '14px',
        }}
      >
        {sessionId && unavailable
          ? t('chatSessionUnavailable')
          : t('adminChatSelectPrompt')}
      </Typography>
    </Box>
  );

  return (
    <>
      <Box
        sx={{
          display: 'flex',
          height: 'calc(100dvh - 120px)',
          minHeight: 480,
          backgroundColor: '#fff',
          border: `1px solid ${hairline}`,
          borderRadius: 3,
          overflow: 'hidden',
        }}
      >
        {showList && (
          <Box
            sx={{
              width: { xs: '100%', md: 360 },
              flexShrink: 0,
              borderRight: { md: `1px solid ${hairline}` },
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <ChatSessionList onSelectSession={handleSelect} />
          </Box>
        )}
        {showConversation && (
          <Box
            sx={{
              flexGrow: 1,
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {conversation}
          </Box>
        )}
        {showInlineDetailsPanel && currentSession && (
          <Box
            sx={{
              width: 300,
              flexShrink: 0,
              borderLeft: `1px solid ${hairline}`,
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {renderDetailsPanel()}
          </Box>
        )}
      </Box>
      <Drawer
        anchor="right"
        open={detailsOpen && showDetailsDrawerButton}
        onClose={() => setDetailsOpen(false)}
        PaperProps={{ sx: { width: 320 } }}
      >
        {detailsOpen &&
          showDetailsDrawerButton &&
          currentSession &&
          renderDetailsPanel(() => setDetailsOpen(false))}
      </Drawer>
      <Snackbar
        open={closedNotice.open}
        autoHideDuration={5000}
        onClose={closedNotice.close}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      >
        <Alert
          onClose={closedNotice.close}
          severity="info"
          variant="filled"
          sx={{ backgroundColor: navy, color: '#fff' }}
        >
          {t('chatSessionClosedByAdmin')}
        </Alert>
      </Snackbar>
    </>
  );
}
