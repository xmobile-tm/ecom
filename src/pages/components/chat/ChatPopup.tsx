import { isStaffGrade } from '@/lib/roles';
import { useChatContext } from '@/pages/lib/ChatContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { fontClassName, hairline, navy } from '@/styles/theme';
import { Box, CircularProgress } from '@mui/material';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/router';
import { type KeyboardEvent, useEffect, useRef } from 'react';

const HIDDEN_SEGMENT_PREFIXES = ['/admin', '/oauth', '/app'] as const;

const isHiddenPathname = (pathname: string): boolean => {
  if (pathname === '/chat') return true;
  if (pathname.startsWith('/user/sign')) return true;
  return HIDDEN_SEGMENT_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
};

const Loading = () => (
  <Box
    sx={{
      flexGrow: 1,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
    }}
  >
    <CircularProgress size={28} sx={{ color: navy }} />
  </Box>
);

// next/dynamic needs its options written out in place.
const CustomerChat = dynamic(
  () => import('@/pages/components/chat/CustomerChat'),
  { ssr: false, loading: Loading },
);
// Its own chunk, so customers never download the staff chat.
const AdminChatPanel = dynamic(
  () => import('@/pages/components/admin/AdminChatPanel'),
  { ssr: false, loading: Loading },
);

export default function ChatPopup() {
  const { isChatPopupOpen, chatPopupSessionId, openChatPopup, closeChatPopup } =
    useChatContext();
  const { user } = useUserContext();
  const platform = usePlatform();
  const router = useRouter();
  const t = useTranslations();
  const windowRef = useRef<HTMLDivElement>(null);

  const isStaff = isStaffGrade(user?.grade);

  const visible =
    isChatPopupOpen &&
    Boolean(user) &&
    platform === 'web' &&
    !isHiddenPathname(router.pathname);

  useEffect(() => {
    if (visible) {
      windowRef.current?.focus();
    }
  }, [visible]);

  if (!visible) {
    return null;
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const container = windowRef.current;
    if (
      !container ||
      !(event.target instanceof Node) ||
      !container.contains(event.target)
    ) {
      return;
    }
    closeChatPopup();
  };

  return (
    <Box
      ref={windowRef}
      role="dialog"
      aria-label={t(isStaff ? 'adminNavChat' : 'chatCustomerSupport')}
      className={isStaff ? fontClassName.className : undefined}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      sx={{
        position: 'fixed',
        right: '24px',
        bottom: '24px',
        width: '400px',
        maxWidth: 'calc(100vw - 48px)',
        height: 'min(620px, calc(100dvh - 48px))',
        backgroundColor: '#fff',
        border: `1px solid ${hairline}`,
        borderRadius: '16px',
        overflow: 'hidden',
        boxShadow: '0 12px 40px rgba(23, 22, 29, 0.18)',
        zIndex: 1200,
        display: 'flex',
        flexDirection: 'column',
        outline: 'none',
        ...(isStaff && {
          '& .MuiTypography-root': { fontFamily: 'inherit' },
        }),
      }}
    >
      {isStaff ? (
        <AdminChatPanel
          popup={{
            sessionId: chatPopupSessionId,
            onNavigate: openChatPopup,
            onClose: closeChatPopup,
          }}
        />
      ) : (
        <CustomerChat
          requestedSessionId={chatPopupSessionId}
          onClose={closeChatPopup}
        />
      )}
    </Box>
  );
}
