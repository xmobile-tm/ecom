import { chatPath } from '@/lib/chatLinks';
import { isStaffDmSession, isStaffOnlySession } from '@/lib/staffDirectChat';
import { isStaffGroupSession } from '@/lib/staffGroupChat';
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
import { useReportViewingChat } from '@/pages/lib/hooks/useReportViewingChat';
import { useSessionClosedNotice } from '@/pages/lib/hooks/useSessionClosedNotice';
import { useNotificationContext } from '@/pages/lib/NotificationContext';
import { takePendingChatOrder } from '@/pages/lib/pendingChatOrder';
import { ChatOrderRef, ChatProductRef, ChatSession } from '@/pages/lib/types';
import {
  chatWallpaperBg,
  fontClassName,
  hairline,
  muted,
  navy,
} from '@/styles/theme';
import {
  Alert,
  Box,
  Drawer,
  Snackbar,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import {
  ArrowLeft,
  CheckCheck,
  Maximize2,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';

const CHAT_PATH = '/admin/chat';

export interface AdminChatPanelProps {
  fullScreen?: boolean;
  onExit?: () => void;
  /**
   * The corner window on store pages. It keeps the open chat here instead of
   * in the page address, which belongs to the page behind it.
   */
  popup?: {
    sessionId?: string;
    onNavigate: (sessionId?: string) => void;
    onClose: () => void;
  };
}

/**
 * Staff chat: session list on the left, conversation on the right. On phones
 * the two are separate screens with a back button. All chat logic stays in
 * ChatContext; this component only wires the existing pieces together.
 */
export default function AdminChatPanel({
  fullScreen = false,
  onExit,
  popup,
}: AdminChatPanelProps) {
  const t = useTranslations();
  const router = useRouter();
  const theme = useTheme();
  const isMdScreen = useMediaQuery(theme.breakpoints.up('md'));
  const isXlScreen = useMediaQuery(theme.breakpoints.up('xl'));
  // The corner window is as narrow as a phone, whatever the screen.
  const isMdUp = isMdScreen && !popup;
  const isXlUp = isXlScreen && !popup;
  const singleColumn = fullScreen || Boolean(popup);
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
  const isStaffOnly = isStaffOnlySession(currentSession?.id);

  const queryId = router.query.session;
  const querySessionId = typeof queryId === 'string' ? queryId : undefined;
  const sessionId = popup ? popup.sessionId : querySessionId;
  const isReady = popup ? true : router.isReady;
  const [unavailable, setUnavailable] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const joiningRef = useRef<string | null>(null);
  const loadedMessagesRef = useRef<string | null>(null);
  const markingAnsweredRef = useRef(false);
  const pushedFromListRef = useRef(false);
  const setCurrentSessionRef = useRef(setCurrentSession);
  setCurrentSessionRef.current = setCurrentSession;
  const chatWindowRef = useRef<ChatWindowHandle>(null);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  // Clear a stale or popped conversation when no chat is asked for
  useEffect(() => {
    if (!isReady || !singleColumn || sessionId) return;
    pushedFromListRef.current = false;
    setCurrentSessionRef.current(undefined);
  }, [isReady, sessionId, singleColumn]);

  // Open the conversation named in the address
  useEffect(() => {
    if (!isReady) return;
    if (!sessionId) {
      joiningRef.current = null;
      setUnavailable(false);
      return;
    }
    if (currentSession?.id === sessionId || joiningRef.current === sessionId) {
      return;
    }
    if (sessions.length === 0) return;
    joiningRef.current = sessionId;
    setUnavailable(false);
    joinSession(sessionId)
      .then((ok) => {
        if (!ok && joiningRef.current === sessionId) {
          setUnavailable(true);
        }
      })
      .catch(() => {
        if (joiningRef.current === sessionId) {
          setUnavailable(true);
        }
      });
  }, [isReady, sessionId, sessions.length, currentSession?.id, joinSession]);

  useEffect(() => {
    if (!currentSession?.id || !chatWindowRef.current) return;
    const order = takePendingChatOrder(currentSession.id);
    if (order) {
      chatWindowRef.current.attachOrder(order);
    }
  }, [currentSession?.id]);

  useEffect(() => {
    if (currentSession?.id) {
      markSessionAsRead(currentSession.id).catch(() => {});
    }
  }, [currentSession?.id, markSessionAsRead]);

  useMarkChatRead(currentSession?.id);
  useReportViewingChat(currentSession?.id);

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
      const ok = await joinSession(session.id, session);
      if (!ok) {
        setUnavailable(true);
        return;
      }
      setUnavailable(false);
      joiningRef.current = session.id;
      if (popup) {
        popup.onNavigate(session.id);
        return;
      }
      const target = `${CHAT_PATH}?session=${session.id}`;
      if (fullScreen) {
        pushedFromListRef.current = true;
        router.push(target, undefined, { shallow: true });
      } else {
        router.replace(target, undefined, { shallow: true });
      }
    } catch {
      setUnavailable(true);
    }
  };

  const handleBack = () => {
    // Keep the URL-join effect guarded until ?session= clears so it doesn't
    // re-join the chat we are leaving.
    joiningRef.current = sessionId ?? null;
    if (fullScreen && pushedFromListRef.current) {
      pushedFromListRef.current = false;
      router.back();
      return;
    }
    setCurrentSession(undefined);
    if (popup) {
      popup.onNavigate(undefined);
      return;
    }
    router.replace(CHAT_PATH, undefined, { shallow: true });
  };

  const handleExpand = () => {
    popup?.onClose();
    router.push(currentSession ? chatPath(currentSession.id, true) : CHAT_PATH);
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
    !isStaffOnly &&
    liveSession != null &&
    isChatUnanswered(liveSession);
  const canEnd =
    currentSession != null &&
    currentSession.status !== 'CLOSED' &&
    !isStaffOnly;
  const showList = isMdUp || !currentSession;
  // One column keeps the list mounted behind the chat so search, filter and scroll
  // are still there on the way back.
  const keepListMounted = singleColumn && !showList;
  const showConversation = isMdUp || !!currentSession;
  const showDetailsPanel =
    currentSession != null &&
    (isMdUp || fullScreen) &&
    !isStaffDmSession(currentSession.id);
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
    showDetailsDrawerButton || canMarkAnswered || canEnd || popup ? (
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
        {popup && (
          <>
            <Tooltip title={t('chatOpenInAdmin')}>
              <span>
                <HeaderIconButton
                  aria-label={t('chatOpenInAdmin')}
                  onClick={handleExpand}
                >
                  <Maximize2 size={18} aria-hidden="true" />
                </HeaderIconButton>
              </span>
            </Tooltip>
            <HeaderIconButton aria-label={t('close')} onClick={popup.onClose}>
              <X size={20} aria-hidden="true" />
            </HeaderIconButton>
          </>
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
        sx={
          singleColumn
            ? {
                display: 'flex',
                height: '100%',
                backgroundColor: '#fff',
                overflow: 'hidden',
              }
            : {
                display: 'flex',
                height: 'calc(100dvh - 120px)',
                minHeight: 480,
                backgroundColor: '#fff',
                border: `1px solid ${hairline}`,
                borderRadius: 3,
                overflow: 'hidden',
              }
        }
      >
        {(showList || keepListMounted) && (
          <Box
            sx={{
              width: singleColumn ? '100%' : { xs: '100%', md: 360 },
              flexShrink: 0,
              borderRight: singleColumn
                ? undefined
                : { md: `1px solid ${hairline}` },
              overflow: 'hidden',
              display: keepListMounted ? 'none' : 'flex',
              flexDirection: 'column',
            }}
          >
            {singleColumn && (
              <Box
                sx={{
                  backgroundColor: navy,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  flexShrink: 0,
                  minHeight: '64px',
                  px: '8px',
                }}
              >
                {!popup && (
                  <HeaderIconButton aria-label={t('chatBack')} onClick={onExit}>
                    <ArrowLeft size={22} />
                  </HeaderIconButton>
                )}
                <Typography
                  component="h1"
                  noWrap
                  sx={{
                    fontSize: '16px',
                    fontWeight: 600,
                    color: '#fff',
                    lineHeight: 1.25,
                    flexGrow: 1,
                    minWidth: 0,
                    pl: popup ? '8px' : 0,
                  }}
                >
                  {t('adminNavChat')}
                </Typography>
                {popup && (
                  <>
                    <HeaderTextButton onClick={handleExpand}>
                      {t('adminPanel')}
                      <Maximize2
                        size={16}
                        aria-hidden="true"
                        style={{ marginLeft: 8 }}
                      />
                    </HeaderTextButton>
                    <HeaderIconButton
                      aria-label={t('close')}
                      onClick={popup.onClose}
                    >
                      <X size={20} aria-hidden="true" />
                    </HeaderIconButton>
                  </>
                )}
              </Box>
            )}
            <Box
              sx={{
                flexGrow: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
              }}
            >
              <ChatSessionList onSelectSession={handleSelect} />
            </Box>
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
        // Above the full-screen phone chat (1300)
        sx={fullScreen ? { zIndex: 1400 } : undefined}
        PaperProps={{
          className: fontClassName.className,
          sx: {
            width: fullScreen ? '100%' : 320,
            '& .MuiTypography-root': { fontFamily: 'inherit' },
          },
        }}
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
