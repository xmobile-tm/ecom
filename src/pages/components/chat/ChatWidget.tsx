import { isStaffGrade } from '@/lib/roles';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { chatClasses } from '@/styles/classMaps/components/chat';
import { colors, navy } from '@/styles/theme';
import { Fab } from '@mui/material';
import { MessageCircle } from 'lucide-react';
import { useRouter } from 'next/router';

interface ChatWidgetProps {
  mobileFabBottom?: number;
}

/**
 * Floating chat bubble for customers and guests: opens the full /chat page.
 * Staff have no bubble; they work in /admin/chat.
 */
const ChatWidget = ({ mobileFabBottom }: ChatWidgetProps) => {
  const { user } = useUserContext();
  const platform = usePlatform();
  const router = useRouter();

  if (isStaffGrade(user?.grade)) return null;

  const handleClick = () => {
    router.push(user ? '/chat' : '/user/signin');
  };

  return (
    <Fab
      aria-label="chat"
      onClick={handleClick}
      className={chatClasses.widget.fab[platform]}
      style={
        platform === 'mobile' && mobileFabBottom != null
          ? { bottom: mobileFabBottom }
          : undefined
      }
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
