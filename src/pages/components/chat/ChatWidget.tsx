import { isStaffGrade } from '@/lib/roles';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { chatClasses } from '@/styles/classMaps/components/chat';
import { colors, navy } from '@/styles/theme';
import { Fab } from '@mui/material';
import { MessageCircle } from 'lucide-react';
import { useRouter } from 'next/router';

/**
 * Floating chat bubble for web customers and guests: opens the full /chat page.
 * Hidden on mobile (the bottom bar has the Chat tab), on /chat itself, and for
 * staff (who work in /admin/chat).
 */
const ChatWidget = () => {
  const { user } = useUserContext();
  const platform = usePlatform();
  const router = useRouter();

  if (
    platform === 'mobile' ||
    isStaffGrade(user?.grade) ||
    router.pathname === '/chat'
  ) {
    return null;
  }

  const handleClick = () => {
    router.push(user ? '/chat' : '/user/signin');
  };

  return (
    <Fab
      aria-label="chat"
      onClick={handleClick}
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
      <MessageCircle size={24} />
    </Fab>
  );
};

export default ChatWidget;
