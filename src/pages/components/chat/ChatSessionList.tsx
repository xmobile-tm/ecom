import { isStaffGrade } from '@/lib/roles';
import {
  isStaffGroupSession,
  STAFF_GROUP_SESSION_ID,
} from '@/lib/staffGroupChat';
import { isStaffDmSession, isStaffOnlySession } from '@/lib/staffDirectChat';
import { isChatUnanswered } from '@/pages/lib/adminBadges';
import ChatStaffList from '@/pages/components/chat/ChatStaffList';
import { useChatContext } from '@/pages/lib/ChatContext';
import { formatLastActiveDate, getInitials } from '@/pages/lib/chatFormat';
import { useChatSearch } from '@/pages/lib/hooks/useChatSearch';
import { useClosedChats } from '@/pages/lib/hooks/useClosedChats';
import { useNotificationContext } from '@/pages/lib/NotificationContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { ChatSession, ProtectedUser } from '@/pages/lib/types';
import {
  chatBubbleOut,
  chatMeta,
  fill,
  hairline,
  ink,
  navy,
  onlineGreen,
} from '@/styles/theme';
import {
  Box,
  CircularProgress,
  Divider,
  IconButton,
  List,
  ListItemButton,
  Typography,
} from '@mui/material';
import { Pin, Search, Users, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import {
  ChangeEvent,
  Fragment,
  UIEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

interface ChatSessionListProps {
  onSelectSession: (session: ChatSession) => void;
}

type SessionTab = 'open' | 'awaiting' | 'admins' | 'closed';

const POLL_INTERVAL_MS = 60000;
const CLOSED_LOAD_MORE_PX = 200;

const lastMessageTime = (session: ChatSession): number => {
  const last = session.messages?.[0];
  const raw = last?.createdAt ?? last?.date ?? session.updatedAt;
  const ms = raw ? new Date(raw).getTime() : 0;
  return Number.isNaN(ms) ? 0 : ms;
};

const FilterTabChip = ({
  label,
  count,
  selected,
  onClick,
}: {
  label: string;
  count?: number;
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
      flexShrink: 0,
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
      {count !== undefined && <span>{count}</span>}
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
  const isDirect = isStaffDmSession(chatSession.id);
  const sessionUser = isDirect
    ? chatSession.users?.find((u) => u.id !== user?.id)
    : chatSession.users?.find((u) => u.grade === 'FREE') ||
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
    } else if (isDirect) {
      senderName = displayName;
    } else {
      senderName = t('chatCustomerSupport');
    }
  }

  const messageSnippet =
    chatSession.match ||
    (lastMessage ? `${senderName}: ${lastMessage.content}` : '');

  const dateRaw =
    lastMessage?.createdAt ?? lastMessage?.date ?? chatSession.updatedAt;
  const messageDate = dateRaw
    ? formatLastActiveDate(dateRaw as string, locale)
    : '';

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
            {chatSession.ratedGood != null &&
              (chatSession.ratedGood ? ' 👍' : ' 👎')}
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
  const [searchQuery, setSearchQuery] = useState('');

  const loadSessionsRef = useRef(loadSessions);
  loadSessionsRef.current = loadSessions;

  useEffect(() => {
    loadSessionsRef.current();
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadSessionsRef.current();
      }
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  const isAdminOrSuperuser = isStaffGrade(user?.grade);
  const currentTab: SessionTab = isAdminOrSuperuser ? activeTab : 'open';
  const search = useChatSearch(isAdminOrSuperuser ? searchQuery : '');
  const closedChats = useClosedChats(
    isAdminOrSuperuser && currentTab === 'closed',
  );

  const staffGroupSession = isAdminOrSuperuser
    ? sessions.find((s) => isStaffGroupSession(s.id))
    : undefined;
  const regularSessions = useMemo(
    () =>
      isAdminOrSuperuser
        ? sessions.filter((s) => !isStaffOnlySession(s.id))
        : sessions,
    [isAdminOrSuperuser, sessions],
  );
  const openSessions = useMemo(
    () =>
      regularSessions.filter(
        (s) => s.status === 'PENDING' || s.status === 'ACTIVE',
      ),
    [regularSessions],
  );
  const awaitingSessions = useMemo(
    () =>
      openSessions
        .filter(isChatUnanswered)
        .sort((a, b) => lastMessageTime(a) - lastMessageTime(b)),
    [openSessions],
  );
  const staffGroupUnreadCount = staffGroupSession
    ? notifications.filter(
        (n) =>
          !n.isRead &&
          n.type === 'CHAT_MESSAGE' &&
          n.sessionId === STAFF_GROUP_SESSION_ID,
      ).length
    : 0;

  const dmUnread = useMemo(() => {
    const counts = new Map<string, number>();
    notifications.forEach((n) => {
      if (n.isRead || n.type !== 'CHAT_MESSAGE' || !n.sessionId) return;
      if (!isStaffDmSession(n.sessionId)) return;
      counts.set(n.sessionId, (counts.get(n.sessionId) ?? 0) + 1);
    });
    return counts;
  }, [notifications]);
  const dmUnreadTotal = Array.from(dmUnread.values()).reduce(
    (sum, count) => sum + count,
    0,
  );
  const showStaffList =
    isAdminOrSuperuser && !search.active && currentTab === 'admins';

  let displayedSessions: ChatSession[];
  if (search.active) {
    displayedSessions = search.sessions;
  } else if (currentTab === 'awaiting') {
    displayedSessions = awaitingSessions;
  } else if (currentTab === 'closed') {
    displayedSessions = closedChats.sessions;
  } else {
    displayedSessions = openSessions;
  }

  let emptyText = t('chatNoActiveChats');
  if (search.active) {
    emptyText = t('chatNoSearchResults');
  } else if (currentTab === 'closed') {
    emptyText = t('chatNoClosedChats');
  }

  const isClosedInitialLoading =
    !search.active &&
    currentTab === 'closed' &&
    closedChats.loading &&
    closedChats.sessions.length === 0;
  const isClosedLoadingMore =
    !search.active &&
    currentTab === 'closed' &&
    closedChats.loading &&
    closedChats.sessions.length > 0;
  const showEmpty =
    !showStaffList &&
    displayedSessions.length === 0 &&
    !(search.active && search.loading) &&
    !isClosedInitialLoading;

  const handleSessionClick = (session: ChatSession) => {
    onSelectSession(session);
  };

  const handleListScroll = (e: UIEvent<HTMLDivElement>) => {
    if (search.active || currentTab !== 'closed') return;
    const el = e.currentTarget;
    if (
      el.scrollHeight - el.scrollTop - el.clientHeight <=
      CLOSED_LOAD_MORE_PX
    ) {
      closedChats.loadMore();
    }
  };

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minWidth: 0,
        backgroundColor: '#fff',
      }}
    >
      {isAdminOrSuperuser && (
        <Box
          sx={{
            px: '12px',
            py: '8px',
            borderBottom: `1px solid ${hairline}`,
            flexShrink: 0,
          }}
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              height: 40,
              px: '12px',
              borderRadius: '20px',
              backgroundColor: fill,
              border: '1px solid transparent',
              '&:focus-within': {
                borderColor: navy,
                backgroundColor: '#fff',
              },
            }}
          >
            <Search
              size={16}
              color={chatMeta}
              aria-hidden="true"
              style={{ flexShrink: 0 }}
            />
            <Box
              component="input"
              type="text"
              value={searchQuery}
              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                setSearchQuery(e.target.value)
              }
              placeholder={t('chatSearchPlaceholder')}
              aria-label={t('chatSearchPlaceholder')}
              maxLength={100}
              sx={{
                flex: 1,
                minWidth: 0,
                border: 'none',
                outline: 'none',
                background: 'transparent',
                color: ink,
                fontSize: '16px',
                lineHeight: 1.4,
                '&::placeholder': { color: chatMeta, opacity: 1 },
              }}
            />
            {search.loading && (
              <CircularProgress size={16} sx={{ color: navy, flexShrink: 0 }} />
            )}
            {searchQuery.length > 0 && (
              <IconButton
                size="small"
                aria-label={t('close')}
                onClick={() => setSearchQuery('')}
                sx={{ color: chatMeta, p: '4px', flexShrink: 0 }}
              >
                <X size={16} aria-hidden="true" />
              </IconButton>
            )}
          </Box>
        </Box>
      )}

      {!search.active && staffGroupSession && (
        <StaffGroupListItem
          session={staffGroupSession}
          user={user}
          locale={locale}
          unreadCount={staffGroupUnreadCount}
          onClick={handleSessionClick}
        />
      )}

      {!search.active && (
        <Box
          role="tablist"
          sx={{
            display: 'flex',
            flexWrap: { xs: 'nowrap', md: 'wrap' },
            alignItems: 'center',
            gap: '8px',
            px: '16px',
            py: '6px',
            borderBottom: `1px solid ${hairline}`,
            flexShrink: 0,
            overflowX: 'auto',
            minWidth: 0,
            scrollbarWidth: 'none',
            '&::-webkit-scrollbar': { display: 'none' },
          }}
        >
          <FilterTabChip
            label={t('chatOpenChats')}
            count={openSessions.length}
            selected={currentTab === 'open'}
            onClick={() => setActiveTab('open')}
          />
          {isAdminOrSuperuser && (
            <>
              <FilterTabChip
                label={t('chatAwaitingReply')}
                count={awaitingSessions.length}
                selected={currentTab === 'awaiting'}
                onClick={() => setActiveTab('awaiting')}
              />
              <FilterTabChip
                label={t('chatGroupMembers')}
                count={dmUnreadTotal || undefined}
                selected={currentTab === 'admins'}
                onClick={() => setActiveTab('admins')}
              />
              <FilterTabChip
                label={t('chatClosedChats')}
                selected={currentTab === 'closed'}
                onClick={() => setActiveTab('closed')}
              />
            </>
          )}
        </Box>
      )}

      <Box
        onScroll={handleListScroll}
        sx={{ flex: 1, overflowY: 'auto', minWidth: 0 }}
      >
        {isClosedInitialLoading && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: '24px' }}>
            <CircularProgress size={24} sx={{ color: navy }} />
          </Box>
        )}

        {showEmpty && (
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
        )}

        {showStaffList && (
          <ChatStaffList
            locale={locale}
            unreadBySession={dmUnread}
            onSelectSession={onSelectSession}
          />
        )}

        {!showStaffList && displayedSessions.length > 0 && (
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

        {isClosedLoadingMore && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: '16px' }}>
            <CircularProgress size={20} sx={{ color: navy }} />
          </Box>
        )}
      </Box>
    </Box>
  );
};

export default ChatSessionList;
