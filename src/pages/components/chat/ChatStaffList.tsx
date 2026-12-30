import BASE_URL from '@/lib/ApiEndpoints';
import { staffDmSessionId } from '@/lib/staffDirectChat';
import { useChatContext } from '@/pages/lib/ChatContext';
import { formatLastActiveDate, getInitials } from '@/pages/lib/chatFormat';
import { useStaffMembers } from '@/pages/lib/hooks/useStaffMembers';
import type { ChatSession, ResponseApi } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import {
  chatBubbleOut,
  chatError,
  chatMeta,
  ink,
  navy,
  onlineGreen,
} from '@/styles/theme';
import { Box, List, ListItemButton, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

export interface ChatStaffListProps {
  locale: string;
  unreadBySession: Map<string, number>;
  onSelectSession: (session: ChatSession) => void;
}

const lastTime = (session?: ChatSession): number => {
  const last = session?.messages?.[0];
  const raw = last?.createdAt ?? last?.date;
  return raw ? new Date(raw).getTime() : 0;
};

const ellipsis = {
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  minWidth: 0,
} as const;

/** The other admins; tapping one opens the private chat with them. */
export default function ChatStaffList({
  locale,
  unreadBySession,
  onSelectSession,
}: ChatStaffListProps) {
  const t = useTranslations();
  const { user, accessToken } = useUserContext();
  const { sessions, onlineUserIds } = useChatContext();
  const members = useStaffMembers(true);
  const [failed, setFailed] = useState(false);
  const openingRef = useRef(false);

  const myId = user?.id ?? '';
  const rows = members
    .filter((member) => member.id !== myId)
    .map((member) => {
      const sessionId = staffDmSessionId(myId, member.id);
      const session = sessions.find((s) => s.id === sessionId);
      return { member, session, unread: unreadBySession.get(sessionId) ?? 0 };
    })
    .sort((a, b) => lastTime(b.session) - lastTime(a.session));

  const open = async (peerId: string, session?: ChatSession) => {
    if (session) {
      onSelectSession(session);
      return;
    }
    if (openingRef.current) return;
    openingRef.current = true;
    setFailed(false);
    try {
      const res = await fetch(`${BASE_URL}/api/chat/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ peerId }),
      });
      const body: ResponseApi<{ session: ChatSession }> = await res.json();
      if (body.success && body.data?.session) {
        onSelectSession(body.data.session);
      } else {
        setFailed(true);
      }
    } catch {
      setFailed(true);
    } finally {
      openingRef.current = false;
    }
  };

  return (
    <>
      {failed && (
        <Typography
          role="alert"
          sx={{ px: '16px', py: '8px', fontSize: '13px', color: chatError }}
        >
          {t('chatOpenFailed')}
        </Typography>
      )}
      <List disablePadding>
        {rows.map(({ member, session, unread }) => {
          const last = session?.messages?.[0];
          const online = onlineUserIds.has(member.id);
          let snippet = t(online ? 'chatOnline' : 'chatOffline');
          if (last) {
            snippet =
              last.senderId === myId
                ? `${t('chatYou')}: ${last.content}`
                : last.content ?? '';
          }
          const date = last?.createdAt ?? last?.date;
          return (
            <ListItemButton
              key={member.id}
              onClick={() => open(member.id, session)}
              sx={{ minHeight: 72, px: '16px', py: '12px', gap: '12px' }}
            >
              <Box sx={{ position: 'relative', flexShrink: 0 }}>
                <Box
                  aria-hidden="true"
                  sx={{
                    width: 48,
                    height: 48,
                    borderRadius: '50%',
                    backgroundColor: chatBubbleOut,
                    color: navy,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 600,
                  }}
                >
                  {getInitials(member.name)}
                </Box>
                {online && (
                  <Box
                    role="img"
                    aria-label={t('chatOnline')}
                    sx={{
                      position: 'absolute',
                      right: 0,
                      bottom: 0,
                      width: 12,
                      height: 12,
                      borderRadius: '50%',
                      backgroundColor: onlineGreen,
                      border: '2px solid #fff',
                      boxSizing: 'border-box',
                    }}
                  />
                )}
              </Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Box sx={{ display: 'flex', gap: '8px' }}>
                  <Typography
                    sx={{
                      ...ellipsis,
                      flex: 1,
                      fontSize: '15px',
                      fontWeight: 600,
                      color: ink,
                    }}
                  >
                    {member.name}
                  </Typography>
                  {date && (
                    <Typography sx={{ fontSize: '12px', color: chatMeta }}>
                      {formatLastActiveDate(date as string, locale)}
                    </Typography>
                  )}
                </Box>
                <Box sx={{ display: 'flex', gap: '8px' }}>
                  <Typography
                    sx={{
                      ...ellipsis,
                      flex: 1,
                      fontSize: '14px',
                      color: chatMeta,
                    }}
                  >
                    {snippet}
                  </Typography>
                  {unread > 0 && (
                    <Box
                      component="span"
                      sx={{
                        backgroundColor: navy,
                        color: '#fff',
                        fontSize: '11px',
                        fontWeight: 600,
                        minWidth: 20,
                        textAlign: 'center',
                        borderRadius: '10px',
                        px: '6px',
                        py: '2px',
                      }}
                    >
                      {unread > 99 ? '99+' : unread}
                    </Box>
                  )}
                </Box>
              </Box>
            </ListItemButton>
          );
        })}
      </List>
    </>
  );
}
