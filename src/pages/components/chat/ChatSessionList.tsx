import { isStaffGrade } from '@/lib/roles';
import {
  isStaffGroupSession,
  STAFF_GROUP_SESSION_ID,
} from '@/lib/staffGroupChat';
import { isChatUnanswered } from '@/pages/lib/adminBadges';
import { useChatContext } from '@/pages/lib/ChatContext';
import { useNotificationContext } from '@/pages/lib/NotificationContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { TK_MONTHS_SHORT } from '@/pages/lib/constants';
import { ChatSession, ProtectedUser } from '@/pages/lib/types';
import {
  chatBubbleOut,
  chatMeta,
  hairline,
  ink,
  navy,
  onlineGreen,
} from '@/styles/theme';
import { Box, Divider, List, ListItemButton, Typography } from '@mui/material';
import { Pin, Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { Fragment, useEffect, useState } from 'react';

interface ChatSessionListProps {
  onSelectSession: (session: ChatSession) => void;
}

type SessionTab = 'open' | 'closed';

const formatLastActiveDate = (dateString: string, locale: string = 'en') => {
  const date = new Date(dateString);
  const now = new Date();

  // map 'ch' locale to 'tk' (Turkmen)
  const activeLocale = locale === 'ch' ? 'tk' : locale;

  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  if (isToday) {
    return date.toLocaleTimeString(activeLocale, {
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  if (date.getFullYear() === now.getFullYear()) {
    if (activeLocale === 'tk') {
      // for Turkmen, use custom short month names
      const month = TK_MONTHS_SHORT[date.getMonth()];
      const day = date.getDate();
      return `${month} ${day}`;
    }

    return date.toLocaleDateString(activeLocale, {
      month: 'short',
      day: 'numeric',
    });
  }

  // show full date for previous years
  return date.toLocaleDateString(activeLocale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
};

const getInitials = (name?: string | null): string => {
  if (!name) return '?';
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  return words
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
};

const FilterTabChip = ({
  label,
  count,
  selected,
  onClick,
}: {
  label: string;
  count: number;
  selected: boolean;
  onClick: () => void;
}) => (
  <Box
    component="button"
    type="button"
    role="tab"
    aria-selected={selected}
    onClick={onClick}
    sx={{
      minHeight: 44,
      py: '4px',
      px: 0,
      border: 'none',
      background: 'transparent',
      cursor: 'pointer',
      display: 'inline-flex',
      alignItems: 'center',
      outline: 'none',
      '&:focus-visible > span': {
        outline: `2px solid ${navy}`,
        outlineOffset: '2px',
      },
    }}
  >
    <Box
      component="span"
      sx={{
        height: 36,
        borderRadius: '18px',
        px: '14px',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        backgroundColor: selected ? navy : chatBubbleOut,
        color: selected ? '#fff' : navy,
        fontSize: '13px',
        fontWeight: 600,
        lineHeight: 1,
        whiteSpace: 'nowrap',
      }}
    >
      <span>{label}</span>
      <span>{count}</span>
    </Box>
  </Box>
);

const SessionListItem = ({
  session: chatSession,
  user,
  locale,
  onlineUserIds,
  onClick,
}: {
  session: ChatSession;
  user: ProtectedUser | null;
  locale: string;
  onlineUserIds: Set<string>;
  onClick: (session: ChatSession) => void;
}) => {
  const t = useTranslations();
  const sessionUser =
    chatSession.users?.find((u) => u.grade === 'FREE') ||
    chatSession.users?.[0];
  const displayName = sessionUser?.name?.trim() || t('chatGuest');
  const initials = getInitials(sessionUser?.name);
  const contactLine = [sessionUser?.email, sessionUser?.phoneNumber]
    .filter(Boolean)
    .join(' · ');

  const lastMessage = chatSession.messages?.[0];
  const awaitingAdminReply = isChatUnanswered(chatSession);
  const isOnline = sessionUser != null && onlineUserIds.has(sessionUser.id);

  let senderName = '';
  if (lastMessage) {
    if (lastMessage.senderRole === 'FREE') {
      senderName = sessionUser ? sessionUser.name : t('chatGuest');
    } else if (lastMessage.senderId === user?.id) {
      senderName = t('chatYou');
    } else {
      senderName = t('chatCustomerSupport');
    }
  }

  const messageSnippet = lastMessage
    ? `${senderName}: ${lastMessage.content}`
    : '';

  const messageDate = lastMessage
    ? formatLastActiveDate(lastMessage.createdAt as string, locale)
    : formatLastActiveDate(chatSession.updatedAt as string, locale);

  return (
    <ListItemButton
      onClick={() => onClick(chatSession)}
      sx={{
        minHeight: 72,
        px: '16px',
        py: '12px',
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        '&:hover': { backgroundColor: '#F5F5F8' },
      }}
    >
      <Box
        sx={{
          position: 'relative',
          width: 48,
          height: 48,
          flexShrink: 0,
        }}
      >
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
            fontSize: '16px',
            fontWeight: 600,
            userSelect: 'none',
          }}
        >
          {initials}
        </Box>
        {isOnline && (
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

      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: '2px',
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <Typography
            sx={{
              fontSize: '15px',
              fontWeight: 600,
              color: ink,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              minWidth: 0,
            }}
          >
            {displayName}
          </Typography>
          <Typography
            sx={{
              fontSize: '12px',
              color: chatMeta,
              flexShrink: 0,
            }}
          >
            {messageDate}
          </Typography>
        </Box>

        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <Typography
            sx={{
              fontSize: '14px',
              color: chatMeta,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              flex: 1,
              minWidth: 0,
            }}
          >
            {messageSnippet}
          </Typography>
          {awaitingAdminReply && (
            <Box
              component="span"
              sx={{
                backgroundColor: navy,
                color: '#fff',
                fontSize: '11px',
                fontWeight: 600,
                lineHeight: 1.3,
                borderRadius: '10px',
                px: '8px',
                py: '2px',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              {t('chatAwaitingReply')}
            </Box>
          )}
        </Box>

        {contactLine && (
          <Typography
            sx={{
              fontSize: '13px',
              color: chatMeta,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {contactLine}
          </Typography>
        )}
      </Box>
    </ListItemButton>
  );
};

const StaffGroupListItem = ({
  session: chatSession,
  user,
  locale,
  unreadCount,
  onClick,
}: {
  session: ChatSession;
  user: ProtectedUser | null;
  locale: string;
  unreadCount: number;
  onClick: (session: ChatSession) => void;
}) => {
  const t = useTranslations();
  const lastMessage = chatSession.messages?.[0];

  let messageSnippet = '';
  if (lastMessage) {
    const senderName =
      lastMessage.senderId === user?.id
        ? t('chatYou')
        : lastMessage.senderName?.trim() || '';
    messageSnippet = senderName
      ? `${senderName}: ${lastMessage.content}`
      : lastMessage.content || '';
  }

  const messageDate = lastMessage?.createdAt
    ? formatLastActiveDate(lastMessage.createdAt as string, locale)
    : '';
  const unreadLabel = unreadCount > 99 ? '99+' : String(unreadCount);

  return (
    <ListItemButton
      onClick={() => onClick(chatSession)}
      sx={{
        minHeight: 72,
        px: '16px',
        py: '12px',
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        flex: '0 0 auto',
        borderBottom: `1px solid ${hairline}`,
        '&:hover': { backgroundColor: '#F5F5F8' },
      }}
    >
      <Box
        aria-hidden="true"
        sx={{
          width: 48,
          height: 48,
          borderRadius: '50%',
          backgroundColor: navy,
          color: '#fff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <Users size={22} color="#fff" aria-hidden="true" />
      </Box>

      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: '2px',
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              minWidth: 0,
            }}
          >
            <Typography
              sx={{
                fontSize: '15px',
                fontWeight: 600,
                color: ink,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                minWidth: 0,
              }}
            >
              {t('chatStaffGroup')}
            </Typography>
            <Pin
              size={14}
              color={chatMeta}
              aria-hidden="true"
              style={{ flexShrink: 0 }}
            />
          </Box>
          {messageDate && (
            <Typography
              sx={{
                fontSize: '12px',
                color: chatMeta,
                flexShrink: 0,
              }}
            >
              {messageDate}
            </Typography>
          )}
        </Box>

        {(messageSnippet || unreadCount > 0) && (
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
            }}
          >
            <Typography
              sx={{
                fontSize: '14px',
                color: chatMeta,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                flex: 1,
                minWidth: 0,
              }}
            >
              {messageSnippet}
            </Typography>
            {unreadCount > 0 && (
              <Box
                component="span"
                sx={{
                  backgroundColor: navy,
                  color: '#fff',
                  fontSize: '11px',
                  fontWeight: 600,
                  lineHeight: 1.3,
                  minWidth: 20,
                  textAlign: 'center',
                  borderRadius: '10px',
                  px: '6px',
                  py: '2px',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                {unreadLabel}
              </Box>
            )}
          </Box>
        )}
      </Box>
    </ListItemButton>
  );
};

const ChatSessionList = ({ onSelectSession }: ChatSessionListProps) => {
  const { user } = useUserContext();
  const { sessions, loadSessions, onlineUserIds } = useChatContext();
  const { notifications } = useNotificationContext();
  const t = useTranslations();
  const router = useRouter();
  const locale = router.locale || 'en';
  const [activeTab, setActiveTab] = useState<SessionTab>('open');

  useEffect(() => {
    loadSessions();
    const interval = setInterval(loadSessions, 10000);
    return () => clearInterval(interval);
  }, []);

  const isAdminOrSuperuser = isStaffGrade(user?.grade);
  const staffGroupSession = isAdminOrSuperuser
    ? sessions.find((s) => isStaffGroupSession(s.id))
    : undefined;
  const regularSessions = isAdminOrSuperuser
    ? sessions.filter((s) => !isStaffGroupSession(s.id))
    : sessions;
  const openSessions = regularSessions.filter(
    (s) => s.status === 'PENDING' || s.status === 'ACTIVE',
  );
  const closedSessions = regularSessions.filter((s) => s.status === 'CLOSED');
  const staffGroupUnreadCount = staffGroupSession
    ? notifications.filter(
        (n) =>
          !n.isRead &&
          n.type === 'CHAT_MESSAGE' &&
          n.sessionId === STAFF_GROUP_SESSION_ID,
      ).length
    : 0;

  const currentTab: SessionTab = isAdminOrSuperuser ? activeTab : 'open';
  const displayedSessions =
    currentTab === 'open' ? openSessions : closedSessions;
  const emptyText =
    currentTab === 'open' ? t('chatNoActiveChats') : t('chatNoClosedChats');

  const handleSessionClick = (session: ChatSession) => {
    onSelectSession(session);
  };

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        backgroundColor: '#fff',
      }}
    >
      {staffGroupSession && (
        <StaffGroupListItem
          session={staffGroupSession}
          user={user}
          locale={locale}
          unreadCount={staffGroupUnreadCount}
          onClick={handleSessionClick}
        />
      )}

      <Box
        role="tablist"
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          px: '16px',
          py: '6px',
          borderBottom: `1px solid ${hairline}`,
          flexShrink: 0,
        }}
      >
        <FilterTabChip
          label={t('chatOpenChats')}
          count={openSessions.length}
          selected={currentTab === 'open'}
          onClick={() => setActiveTab('open')}
        />
        {isAdminOrSuperuser && (
          <FilterTabChip
            label={t('chatClosedChats')}
            count={closedSessions.length}
            selected={currentTab === 'closed'}
            onClick={() => setActiveTab('closed')}
          />
        )}
      </Box>

      <Box sx={{ flex: 1, overflowY: 'auto' }}>
        {displayedSessions.length === 0 ? (
          <Box
            sx={{
              px: '16px',
              py: '32px',
              textAlign: 'center',
            }}
          >
            <Typography sx={{ fontSize: '14px', color: chatMeta }}>
              {emptyText}
            </Typography>
          </Box>
        ) : (
          <List disablePadding>
            {displayedSessions.map((session, index) => (
              <Fragment key={session.id}>
                <SessionListItem
                  session={session}
                  user={user}
                  locale={locale}
                  onlineUserIds={onlineUserIds}
                  onClick={handleSessionClick}
                />
                {index < displayedSessions.length - 1 && (
                  <Divider
                    component="li"
                    sx={{ ml: '76px', borderColor: hairline }}
                  />
                )}
              </Fragment>
            ))}
          </List>
        )}
      </Box>
    </Box>
  );
};

export default ChatSessionList;
