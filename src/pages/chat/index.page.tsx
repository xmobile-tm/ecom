import { chatPath } from '@/lib/chatLinks';
import { isStaffGrade } from '@/lib/roles';
import CustomerChat from '@/pages/components/chat/CustomerChat';
import { useChatContext } from '@/pages/lib/ChatContext';
import { hasInAppHistory } from '@/pages/lib/inAppHistory';
import { useVisualViewport } from '@/pages/lib/useVisualViewport';
import { useUserContext } from '@/pages/lib/UserContext';
import { navy } from '@/styles/theme';
import {
  Box,
  CircularProgress,
  Paper,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { GetServerSideProps } from 'next';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useRef, useState } from 'react';

export const getServerSideProps: GetServerSideProps = async (context) => {
  return {
    props: {
      messages: (await import(`../../i18n/${context.locale}.json`)).default,
    },
  };
};

export default function ChatPage() {
  const router = useRouter();
  const theme = useTheme();
  const isDesktop = useMediaQuery(theme.breakpoints.up('md'));
  const [mounted, setMounted] = useState(false);
  const desktopRedirectedRef = useRef(false);
  const { sessionId } = router.query;
  const { user, isLoading: userLoading } = useUserContext();
  const { openChatPopup } = useChatContext();
  const visualViewport = useVisualViewport();

  const requestedSessionId =
    typeof sessionId === 'string' ? sessionId : undefined;
  const isAdmin = isStaffGrade(user?.grade);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Redirect to sign in if not authenticated
  useEffect(() => {
    if (!userLoading && !user) {
      router.push('/user/signin');
    }
  }, [user, userLoading, router]);

  // Staff work in /admin/chat; old links (push, bookmarks) land here first
  useEffect(() => {
    if (!isAdmin || !router.isReady) return;
    router.replace(
      requestedSessionId ? chatPath(requestedSessionId, true) : '/admin/chat',
    );
  }, [isAdmin, router, requestedSessionId]);

  // Desktop customers use the floating popup instead of the /chat page
  useEffect(() => {
    if (
      !mounted ||
      userLoading ||
      !user ||
      isAdmin ||
      !isDesktop ||
      !router.isReady ||
      desktopRedirectedRef.current
    ) {
      return;
    }
    desktopRedirectedRef.current = true;
    openChatPopup(requestedSessionId);
    router.replace('/');
  }, [
    mounted,
    userLoading,
    user,
    isAdmin,
    isDesktop,
    router.isReady,
    requestedSessionId,
    openChatPopup,
    router,
  ]);

  const handleBack = useCallback(() => {
    if (hasInAppHistory()) {
      router.back();
    } else {
      router.push('/');
    }
  }, [router]);

  const handleSessionChange = useCallback(
    (id: string) => {
      router.replace(`/chat?sessionId=${id}`, undefined, {
        shallow: true,
      });
    },
    [router],
  );

  if (mounted && !userLoading && !user) {
    return null;
  }

  const showPhoneChat =
    mounted &&
    !userLoading &&
    router.isReady &&
    Boolean(user) &&
    !isAdmin &&
    !isDesktop;

  return (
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
      {showPhoneChat ? (
        <CustomerChat
          requestedSessionId={requestedSessionId}
          onSessionChange={handleSessionChange}
          onBack={handleBack}
        />
      ) : (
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
      )}
    </Paper>
  );
}
