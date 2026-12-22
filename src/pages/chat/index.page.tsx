import ChatHeader, {
  HeaderIconButton,
} from '@/pages/components/chat/ChatHeader';
import ChatSessionList from '@/pages/components/chat/ChatSessionList';
import ChatWindow from '@/pages/components/chat/ChatWindow';
import { chatPath } from '@/lib/chatLinks';
import { isStaffGrade } from '@/lib/roles';
import { useChatContext } from '@/pages/lib/ChatContext';
import { hasInAppHistory } from '@/pages/lib/inAppHistory';
import { useSessionClosedNotice } from '@/pages/lib/hooks/useSessionClosedNotice';
import { SUPPORT_PHONES } from '@/pages/lib/constants';
import { useNotificationContext } from '@/pages/lib/NotificationContext';
import { useVisualViewport } from '@/pages/lib/useVisualViewport';
import { ChatSession } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { chatWallpaperBg, colors, ink, muted, navy } from '@/styles/theme';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Paper,
  Snackbar,
  Typography,
} from '@mui/material';
import { Phone } from 'lucide-react';
import { GetServerSideProps } from 'next';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { ReactNode, useEffect, useRef, useState } from 'react';

// Store support line (primary of the three in SUPPORT_PHONES), dialed from the chat header
const [STORE_PHONE] = SUPPORT_PHONES;
export const getServerSideProps: GetServerSideProps = async (context) => {
  return {
    props: {
      messages: (await import(`../../i18n/${context.locale}.json`)).default,
    },
  };
};

export default function ChatPage() {
  const router = useRouter();
  const { sessionId } = router.query;
  const { user, isLoading: userLoading } = useUserContext();
  const t = useTranslations();
  const {
    isConnected,
    currentSession,
    createSession,
    setCurrentSession,
    endSession,
    loadSessions,
    loadMessages,
    sessions,
    joinSession,
    messages,
  } = useChatContext();
  const { markSessionAsRead } = useNotificationContext();

  const [loading, setLoading] = useState(false);
  const [showUnavailableAlert, setShowUnavailableAlert] = useState(false);
  const visualViewport = useVisualViewport();
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const initializedSessionIdRef = useRef<string | null>(null);
  const messagesLoadedRef = useRef<string | null>(null);

  const isAdmin = isStaffGrade(user?.grade);

  // Staff work in /admin/chat; old links (push, bookmarks) land here first
  useEffect(() => {
    if (!isAdmin || !router.isReady) return;
    router.replace(
      typeof sessionId === 'string' ? chatPath(sessionId, true) : '/admin/chat',
    );
  }, [isAdmin, router, sessionId]);
  const isParticipant = currentSession?.users?.some((u) => u.id === user?.id);
  const canManageSession =
    isAdmin && isParticipant && currentSession?.status !== 'CLOSED';

  const closedNotice = useSessionClosedNotice(isAdmin);

  // Redirect to sign in if not authenticated
  useEffect(() => {
    if (!userLoading && !user) {
      router.push('/user/signin');
    }
  }, [user, userLoading, router]);

  // Load sessions on mount
  useEffect(() => {
    if (user && !userLoading) {
      loadSessions();
    }
  }, [user, userLoading, loadSessions]);

  // Handle sessionId from query params
  useEffect(() => {
    if (!user || userLoading) {
      setIsInitializing(false);
      initializedSessionIdRef.current = null;
      return;
    }

    const initializeSession = async () => {
      // Wait for sessions to load if we have a sessionId
      if (sessionId && typeof sessionId === 'string') {
        // Already in this session: no lookup, no error
        if (currentSession?.id === sessionId) {
          initializedSessionIdRef.current = sessionId;
          setSessionError(null);
          setIsInitializing(false);
          return;
        }

        // Already attempted initialization for this sessionId: settle without refetching
        if (initializedSessionIdRef.current === sessionId) {
          setIsInitializing(false);
          return;
        }

        initializedSessionIdRef.current = sessionId;
        setIsInitializing(true);
        setSessionError(null);

        let session = sessions.find((s) => s.id === sessionId);
        if (!session) {
          const freshSessions = await loadSessions();
          session = freshSessions.find((s) => s.id === sessionId);
        }

        if (session) {
          try {
            // Reset messages loaded ref so we can load messages when WebSocket connects
            messagesLoadedRef.current = null;
            const success = await joinSession(sessionId);
            if (!success) {
              setShowUnavailableAlert(true);
              setSessionError('chatSessionUnavailable');
            } else if (!isConnected) {
              // If WebSocket isn't connected, messages weren't loaded
              // They will be loaded when WebSocket connects via the useEffect
              messagesLoadedRef.current = null;
            }
          } catch (error) {
            console.error('Failed to join session:', error);
            setSessionError('chatNotParticipant');
          }
        } else {
          // Closed, deleted, or not ours: the list only holds what we can open
          setSessionError('chatSessionUnavailable');
        }
        setIsInitializing(false);
        return;
      }

      // No sessionId in URL - reset initialized ref
      if (initializedSessionIdRef.current !== null) {
        initializedSessionIdRef.current = null;
      }

      // No sessionId in URL
      setIsInitializing(true);
      if (isAdmin) {
        // Admin: show session list (no auto-selection)
        setIsInitializing(false);
        return;
      }

      // Free user: auto-select active session or show start chat
      // Only auto-select if we have sessions loaded and no current session
      if (sessions.length > 0 && !currentSession) {
        const userSession = sessions[0];
        setCurrentSession(userSession);
        // Update URL to include sessionId for consistency
        router.replace(`/chat?sessionId=${userSession.id}`, undefined, {
          shallow: true,
        });
        if (isConnected) {
          loadMessages(userSession.id);
        }
      }
      setIsInitializing(false);
    };

    initializeSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    sessionId,
    user,
    userLoading,
    sessions,
    // Include sessions so we can react when they load
    // But use initializedSessionIdRef to prevent re-joining
  ]);

  // Mark session notifications as read when they come from deeplink
  useEffect(() => {
    if (currentSession?.id) {
      markSessionAsRead(currentSession.id).catch((error) => {
        console.error('Failed to mark session as read:', error);
      });
    }
  }, [currentSession?.id, markSessionAsRead]);

  // Load messages when WebSocket connects and we have a session but no messages
  useEffect(() => {
    if (
      isConnected &&
      currentSession &&
      currentSession.id &&
      (isAdmin || currentSession.status !== 'CLOSED') &&
      messages.length === 0 &&
      !isInitializing &&
      messagesLoadedRef.current !== currentSession.id
    ) {
      // WebSocket just connected and we have a session but no messages loaded
      messagesLoadedRef.current = currentSession.id;
      loadMessages(currentSession.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isConnected,
    currentSession?.id,
    messages.length,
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
      initializedSessionIdRef.current = newSession.id;
      setSessionError(null);
      // Update URL to include sessionId
      router.replace(`/chat?sessionId=${newSession.id}`, undefined, {
        shallow: true,
      });
    }
    setLoading(false);
  };

  const handleSessionSelect = async (session: ChatSession) => {
    try {
      const success = await joinSession(session.id);
      if (!success) {
        setShowUnavailableAlert(true);
      } else {
        // Update URL with sessionId
        router.replace(`/chat?sessionId=${session.id}`, undefined, {
          shallow: true,
        });
      }
    } catch (error) {
      console.error('Failed to join session', error);
    }
  };

  const handleBackToSessionList = () => {
    setCurrentSession(undefined);
    router.replace('/chat', undefined, { shallow: true });
  };

  const handleEndSession = async () => {
    if (!currentSession || !isAdmin) return;

    // eslint-disable-next-line no-alert
    if (window.confirm(t('chatConfirmEndSession'))) {
      await endSession(currentSession.id);
      setCurrentSession(undefined);
      router.replace('/chat', undefined, { shallow: true });
    }
  };

  const handleBack = () => {
    if (hasInAppHistory()) {
      router.back();
    } else {
      router.push('/');
    }
  };

  const renderHeader = () => {
    const onBack =
      currentSession && isAdmin ? handleBackToSessionList : handleBack;

    let actions: ReactNode;
    if (isAdmin) {
      if (canManageSession) {
        actions = (
          <Button
            size="small"
            variant="text"
            onClick={handleEndSession}
            sx={{
              color: '#fff',
              minWidth: 'auto',
              minHeight: '44px',
              px: 1.5,
              fontSize: '14px',
              fontWeight: 600,
              textTransform: 'none',
              '&:hover': {
                backgroundColor: 'rgba(255, 255, 255, 0.12)',
              },
            }}
          >
            {t('chatEndButton')}
          </Button>
        );
      }
    } else {
      actions = (
        <HeaderIconButton
          href={`tel:${STORE_PHONE.dial}`}
          aria-label={STORE_PHONE.display}
        >
          <Phone size={20} />
        </HeaderIconButton>
      );
    }

    return <ChatHeader isAdmin={isAdmin} onBack={onBack} actions={actions} />;
  };

  const renderContent = () => {
    // Show loading while initializing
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

    // Show error if session not found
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

    // Admin view
    if (isAdmin) {
      return currentSession ? (
        <ChatWindow />
      ) : (
        <ChatSessionList onSelectSession={handleSessionSelect} />
      );
    }

    // Free user view (keep transcript visible when CLOSED)
    if (currentSession) {
      return <ChatWindow onStartNew={handleStartChatUser} />;
    }

    // Show start view when no session exists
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

  // Don't render anything if redirecting
  if (!userLoading && !user) {
    return null;
  }

  return (
    <>
      <Paper
        sx={{
          position: 'fixed',
          top: visualViewport ? visualViewport.offsetTop : 0,
          left: 0,
          right: 0,
          width: '100%',
          height: visualViewport ? visualViewport.height : '100%',
          zIndex: 1300,
          borderRadius: 0,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {renderHeader()}
        <Box
          sx={{
            flexGrow: 1,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {renderContent()}
        </Box>
      </Paper>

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
