import ChatHeader, {
  HeaderIconButton,
} from '@/pages/components/chat/ChatHeader';
import ChatRatingCard from '@/pages/components/chat/ChatRatingCard';
import ChatWindow from '@/pages/components/chat/ChatWindow';
import { useChatContext } from '@/pages/lib/ChatContext';
import { SUPPORT_PHONES } from '@/pages/lib/constants';
import { useMarkChatRead } from '@/pages/lib/hooks/useMarkChatRead';
import { useReportViewingChat } from '@/pages/lib/hooks/useReportViewingChat';
import { useSessionClosedNotice } from '@/pages/lib/hooks/useSessionClosedNotice';
import { useNotificationContext } from '@/pages/lib/NotificationContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { chatWallpaperBg, colors, ink, muted, navy } from '@/styles/theme';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Snackbar,
  Typography,
} from '@mui/material';
import { Phone, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

// Store support line (primary of the three in SUPPORT_PHONES), dialed from the chat header
const [STORE_PHONE] = SUPPORT_PHONES;

export const CHAT_SESSION_RETRY_MS = 3000;

export interface CustomerChatProps {
  requestedSessionId?: string;
  onSessionChange?: (id: string) => void;
  onBack?: () => void;
  onClose?: () => void;
}

export default function CustomerChat({
  requestedSessionId,
  onSessionChange,
  onBack,
  onClose,
}: CustomerChatProps) {
  const { user, isLoading: userLoading } = useUserContext();
  const t = useTranslations();
  const {
    isConnected,
    currentSession,
    createSession,
    setCurrentSession,
    loadSessions,
    loadMessages,
    sessions,
    joinSession,
    messages,
  } = useChatContext();
  const { markSessionAsRead } = useNotificationContext();

  const [loading, setLoading] = useState(false);
  const [showUnavailableAlert, setShowUnavailableAlert] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const [listLoadedFor, setListLoadedFor] = useState<string | null>(null);
  const initializedSessionIdRef = useRef<string | null>(null);
  const joiningSessionIdRef = useRef<string | null>(null);
  const requestedSessionIdRef = useRef(requestedSessionId);
  requestedSessionIdRef.current = requestedSessionId;
  const messagesLoadedRef = useRef<string | null>(null);

  const closedNotice = useSessionClosedNotice(false);

  // Load sessions on mount or request change, retrying when a requested session fetch fails
  useEffect(() => {
    if (!user || userLoading) return undefined;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const key = requestedSessionId ?? '';
    setListLoadedFor(null);

    const load = async () => {
      const list = await loadSessions();
      if (cancelled) return;
      if (list) {
        setListLoadedFor(key);
      } else if (requestedSessionId) {
        timer = setTimeout(load, CHAT_SESSION_RETRY_MS);
      }
    };

    load();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [user, userLoading, loadSessions, requestedSessionId]);

  // Join the requested session or auto-select the first active one
  useEffect(() => {
    if (!user || userLoading) {
      setIsInitializing(false);
      initializedSessionIdRef.current = null;
      return;
    }

    const initializeSession = async () => {
      if (requestedSessionId) {
        if (currentSession?.id === requestedSessionId) {
          initializedSessionIdRef.current = requestedSessionId;
          setSessionError(null);
          setIsInitializing(false);
          return;
        }

        if (initializedSessionIdRef.current === requestedSessionId) {
          if (joiningSessionIdRef.current !== requestedSessionId) {
            setIsInitializing(false);
          }
          return;
        }

        const session = sessions.find((s) => s.id === requestedSessionId);

        if (session) {
          initializedSessionIdRef.current = requestedSessionId;
          joiningSessionIdRef.current = requestedSessionId;
          setIsInitializing(true);
          setSessionError(null);
          try {
            messagesLoadedRef.current = null;
            const success = await joinSession(requestedSessionId);
            if (requestedSessionIdRef.current !== requestedSessionId) {
              return;
            }
            if (!success) {
              setShowUnavailableAlert(true);
              setSessionError('chatSessionUnavailable');
            } else if (!isConnected) {
              messagesLoadedRef.current = null;
            }
          } catch (error) {
            if (requestedSessionIdRef.current !== requestedSessionId) {
              return;
            }
            console.error('Failed to join session:', error);
            setSessionError('chatNotParticipant');
          } finally {
            if (joiningSessionIdRef.current === requestedSessionId) {
              joiningSessionIdRef.current = null;
            }
          }
          setIsInitializing(false);
          return;
        }

        if (listLoadedFor === requestedSessionId) {
          setSessionError('chatSessionUnavailable');
          setIsInitializing(false);
          return;
        }

        setSessionError(null);
        setIsInitializing(true);
        return;
      }

      if (initializedSessionIdRef.current !== null) {
        initializedSessionIdRef.current = null;
      }

      setSessionError(null);
      setIsInitializing(true);

      if (sessions.length > 0 && !currentSession) {
        const userSession = sessions[0];
        setCurrentSession(userSession);
        onSessionChange?.(userSession.id);
        if (isConnected) {
          messagesLoadedRef.current = userSession.id;
          loadMessages(userSession.id);
        }
      }
      setIsInitializing(false);
    };

    initializeSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedSessionId, user, userLoading, sessions, listLoadedFor]);

  // Mark session notifications as read when a session opens
  useEffect(() => {
    if (currentSession?.id) {
      markSessionAsRead(currentSession.id).catch((error) => {
        console.error('Failed to mark session as read:', error);
      });
    }
  }, [currentSession?.id, markSessionAsRead]);

  // Mark replies arriving while the chat is open as read
  useMarkChatRead(currentSession?.id);
  useReportViewingChat(currentSession?.id);

  const hasServerMessages = messages.some((m) => Boolean(m.messageId));

  // Load messages when WebSocket connects and we have a session without server history
  useEffect(() => {
    if (
      isConnected &&
      currentSession &&
      currentSession.id &&
      currentSession.status !== 'CLOSED' &&
      !hasServerMessages &&
      !isInitializing &&
      messagesLoadedRef.current !== currentSession.id
    ) {
      messagesLoadedRef.current = currentSession.id;
      loadMessages(currentSession.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isConnected,
    currentSession?.id,
    currentSession?.status,
    hasServerMessages,
    isInitializing,
    loadMessages,
  ]);

  // Reset messages loaded ref when session changes
  useEffect(() => {
    if (currentSession?.id !== messagesLoadedRef.current) {
      messagesLoadedRef.current = null;
    }
  }, [currentSession?.id]);

  const handleStartChatUser = async () => {
    setLoading(true);
    const newSession = await createSession();
    if (newSession) {
      // Keep an existing requestedSessionId marked handled so a popup without
      // onSessionChange does not fall back to the closed session when sessions update.
      if (requestedSessionId) {
        initializedSessionIdRef.current = requestedSessionId;
      }
      setSessionError(null);
      onSessionChange?.(newSession.id);
    }
    setLoading(false);
  };

  const headerActions = (
    <>
      <HeaderIconButton
        href={`tel:${STORE_PHONE.dial}`}
        aria-label={STORE_PHONE.display}
      >
        <Phone size={20} />
      </HeaderIconButton>
      {onClose && (
        <HeaderIconButton aria-label={t('close')} onClick={onClose}>
          <X size={20} />
        </HeaderIconButton>
      )}
    </>
  );

  const renderContent = () => {
    if (isInitializing || userLoading) {
      return (
        <Box
          sx={{
            flexGrow: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <CircularProgress sx={{ color: navy }} />
        </Box>
      );
    }

    if (sessionError) {
      return (
        <Box
          sx={{
            flexGrow: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            p: 3,
            gap: 2,
          }}
        >
          <Typography align="center" sx={{ fontSize: '14px', color: muted }}>
            {sessionError === 'chatSessionUnavailable'
              ? t('chatSessionUnavailable')
              : t('chatNotParticipant')}
          </Typography>
        </Box>
      );
    }

    if (currentSession) {
      return <ChatWindow onStartNew={handleStartChatUser} />;
    }

    return (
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
        <Box
          sx={{
            position: 'relative',
            zIndex: 1,
            backgroundColor: '#fff',
            borderRadius: '12px',
            p: '24px',
            maxWidth: '360px',
            width: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 2,
            boxShadow: '0 1px 4px rgba(23, 22, 29, 0.08)',
          }}
        >
          <ChatRatingCard />
          <Typography align="center" sx={{ fontSize: '15px', color: ink }}>
            {t('chatNeedHelpPrompt')}
          </Typography>
          <Button
            variant="contained"
            onClick={handleStartChatUser}
            disabled={loading || !isConnected}
            sx={{
              backgroundColor: navy,
              color: '#fff',
              textTransform: 'none',
              borderRadius: '24px',
              minHeight: '48px',
              fontSize: '15px',
              fontWeight: 600,
              px: 3,
              '&:hover': {
                backgroundColor: colors.buttonHoverBg,
              },
            }}
          >
            {loading ? (
              <CircularProgress size={24} color="inherit" />
            ) : (
              t('chatStartChatButton')
            )}
          </Button>
        </Box>
      </Box>
    );
  };

  return (
    <>
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          minHeight: 0,
          flexGrow: 1,
        }}
      >
        <ChatHeader isAdmin={false} onBack={onBack} actions={headerActions} />
        <Box
          sx={{
            flexGrow: 1,
            minHeight: 0,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {renderContent()}
        </Box>
      </Box>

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

      <Snackbar
        open={showUnavailableAlert}
        autoHideDuration={5000}
        onClose={() => setShowUnavailableAlert(false)}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      >
        <Alert
          onClose={() => setShowUnavailableAlert(false)}
          severity="info"
          variant="filled"
          sx={{ backgroundColor: navy, color: '#fff' }}
        >
          {t('chatSessionUnavailable')}
        </Alert>
      </Snackbar>
    </>
  );
}
