import { chatPath } from '@/lib/chatLinks';
import { isHelperGrade, isStaffGrade } from '@/lib/roles';
import { useChatContext } from '@/pages/lib/ChatContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { useRouter } from 'next/router';
import { type MouseEvent, useCallback } from 'react';

export function useOpenChat(): (sessionId?: string) => void {
  const { user } = useUserContext();
  const { openChatPopup } = useChatContext();
  const platform = usePlatform();
  const router = useRouter();

  return useCallback(
    (sessionId?: string) => {
      if (!user) {
        router.push('/user/signin');
        return;
      }
      // A Helper can't open a customer chat yet.
      if (isHelperGrade(user.grade)) return;
      if (isStaffGrade(user.grade)) {
        router.push(sessionId ? chatPath(sessionId, true) : '/admin/chat');
        return;
      }
      if (platform === 'web') {
        openChatPopup(sessionId);
        return;
      }
      router.push(sessionId ? chatPath(sessionId, false) : '/chat');
    },
    [user, platform, openChatPopup, router],
  );
}

/**
 * For real links to /chat: a plain click by a customer on web opens the popup
 * in place; anything else (new tab, phone, guest, staff) follows the link.
 */
export function useChatLinkClick(): (
  event: MouseEvent<HTMLAnchorElement>,
) => void {
  const { user } = useUserContext();
  const platform = usePlatform();
  const openChat = useOpenChat();

  return (event) => {
    if (
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    if (user && !isStaffGrade(user.grade) && platform === 'web') {
      event.preventDefault();
      openChat();
    }
  };
}
