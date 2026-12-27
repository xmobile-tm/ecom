import { isStaffGrade } from '@/lib/roles';
import { useChatContext } from '@/pages/lib/ChatContext';
import { useOpenChat } from '@/pages/lib/hooks/useOpenChat';
import { useNotificationContext } from '@/pages/lib/NotificationContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { chatClasses } from '@/styles/classMaps/components/chat';
import { colors, navy, red } from '@/styles/theme';
import { Badge, Fab } from '@mui/material';
import { MessageCircle } from 'lucide-react';
import { useRouter } from 'next/router';

/**
 * Floating chat bubble for web customers and guests. Hidden on mobile (the
 * bottom bar has the Chat tab), on /chat itself, while the popup is open, and
 * for staff (who work in /admin/chat).
 */
const ChatWidget = () => {
  const { user } = useUserContext();
  const { isChatPopupOpen } = useChatContext();
  const { notifications } = useNotificationContext();
  const platform = usePlatform();
  const router = useRouter();
  const openChat = useOpenChat();

  if (
    platform === 'mobile' ||
    isStaffGrade(user?.grade) ||
    router.pathname === '/chat' ||
    isChatPopupOpen
  ) {
    return null;
  }

  const unreadChatCount = user
    ? notifications.filter((n) => n.type === 'CHAT_MESSAGE' && !n.isRead).length
    : 0;

  return (
    <Fab
      aria-label="chat"
      onClick={() => openChat()}
      className={chatClasses.widget.fab.web}
      sx={{
        backgroundColor: navy,
        color: 'white',
        zIndex: 1400,
        '&:hover': {
          backgroundColor: colors.buttonHoverBg,
        },
      }}
    >
      <Badge
        badgeContent={unreadChatCount}
        max={99}
        color="error"
        sx={{
          '& .MuiBadge-badge': {
            backgroundColor: red,
            color: '#fff',
            fontSize: '11px',
            fontWeight: 700,
            minWidth: '18px',
            height: '18px',
            padding: '0 4px',
            top: -6,
            right: -6,
          },
        }}
      >
        <MessageCircle size={24} />
      </Badge>
    </Fab>
  );
};

export default ChatWidget;
