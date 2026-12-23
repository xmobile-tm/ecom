// @vitest-environment jsdom

import { STAFF_GROUP_SESSION_ID } from '@/lib/staffGroupChat';
import ChatSessionList from '@/pages/components/chat/ChatSessionList';
import type {
  ChatSession,
  InAppNotification,
  ProtectedUser,
} from '@/pages/lib/types';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const mockLoadSessions = vi.fn();

const mockChatContext = {
  sessions: [] as ChatSession[],
  loadSessions: mockLoadSessions,
  onlineUserIds: new Set<string>(),
};

const mockNotificationContext = {
  notifications: [] as InAppNotification[],
};

const mockAdminUser: ProtectedUser = {
  id: 'admin-1',
  name: 'Admin User',
  email: 'admin@xmobile.tm',
  phoneNumber: '+99361000000',
  grade: 'ADMIN',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
} as ProtectedUser;

const mockUserContext: { user: ProtectedUser | null } = {
  user: mockAdminUser,
};

vi.mock('@/pages/lib/ChatContext', () => ({
  useChatContext: () => mockChatContext,
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => mockUserContext,
}));

vi.mock('@/pages/lib/NotificationContext', () => ({
  useNotificationContext: () => mockNotificationContext,
}));

vi.mock('next/router', () => ({
  useRouter: () => ({ locale: 'en' }),
}));

function makeCustomer(overrides: Partial<ProtectedUser> = {}): ProtectedUser {
  return {
    id: 'cust-1',
    name: 'Aman Berdiyew',
    email: 'aman@example.com',
    phoneNumber: '+99362111222',
    grade: 'FREE',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  } as ProtectedUser;
}

function makeSession(overrides: Partial<ChatSession> = {}): ChatSession {
  return {
    id: 'sess-1',
    status: 'ACTIVE',
    createdAt: '2026-12-22T08:00:00Z',
    updatedAt: '2026-12-22T09:00:00Z',
    users: [makeCustomer()],
    messages: [
      {
        type: 'message',
        sessionId: 'sess-1',
        senderId: 'cust-1',
        senderRole: 'FREE',
        content: 'Hello, is this phone in stock?',
        createdAt: '2026-12-22T09:00:00Z',
      },
    ],
    ...overrides,
  };
}

function makeStaffGroupSession(
  overrides: Partial<ChatSession> = {},
): ChatSession {
  return {
    id: STAFF_GROUP_SESSION_ID,
    status: 'ACTIVE',
    createdAt: '2026-12-22T08:00:00Z',
    updatedAt: '2026-12-22T09:00:00Z',
    users: [],
    messages: [
      {
        type: 'message',
        sessionId: STAFF_GROUP_SESSION_ID,
        senderId: 'admin-2',
        senderRole: 'ADMIN',
        senderName: 'Merdan',
        content: 'Order #42 is ready',
        createdAt: '2026-12-22T09:30:00Z',
      },
    ],
    ...overrides,
  };
}

function makeNotification(
  overrides: Partial<InAppNotification> = {},
): InAppNotification {
  return {
    id: 'n-1',
    userId: 'admin-1',
    sessionId: STAFF_GROUP_SESSION_ID,
    type: 'CHAT_MESSAGE',
    content: 'Order #42 is ready',
    isRead: false,
    createdAt: '2026-12-22T09:30:00Z',
    updatedAt: '2026-12-22T09:30:00Z',
    ...overrides,
  };
}

describe('ChatSessionList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockChatContext.sessions = [];
    mockChatContext.onlineUserIds = new Set();
    mockNotificationContext.notifications = [];
    mockUserContext.user = mockAdminUser;
  });

  it('switches between open and closed with chips', async () => {
    const user = userEvent.setup();
    const openSession = makeSession({
      id: 'sess-open',
      status: 'ACTIVE',
      users: [makeCustomer({ id: 'c-open', name: 'Aman Berdiyew' })],
    });
    const closedSession = makeSession({
      id: 'sess-closed',
      status: 'CLOSED',
      users: [makeCustomer({ id: 'c-closed', name: 'Selbi Annayewa' })],
      messages: [
        {
          type: 'message',
          sessionId: 'sess-closed',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'Glad we could help!',
          createdAt: '2026-12-21T10:00:00Z',
        },
      ],
    });
    mockChatContext.sessions = [openSession, closedSession];

    renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    const openTab = screen.getByRole('tab', { name: /Open/ });
    const closedTab = screen.getByRole('tab', { name: /Closed/ });

    expect(openTab).toHaveAttribute('aria-selected', 'true');
    expect(closedTab).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByText('Aman Berdiyew')).toBeInTheDocument();
    expect(screen.queryByText('Selbi Annayewa')).not.toBeInTheDocument();

    await user.click(closedTab);

    expect(openTab).toHaveAttribute('aria-selected', 'false');
    expect(closedTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Selbi Annayewa')).toBeInTheDocument();
    expect(screen.queryByText('Aman Berdiyew')).not.toBeInTheDocument();
  });

  it('labels sessions awaiting reply', () => {
    const awaitingSession = makeSession({
      id: 'sess-awaiting',
      status: 'ACTIVE',
      users: [makeCustomer({ id: 'c-1', name: 'Aman Berdiyew' })],
      messages: [
        {
          type: 'message',
          sessionId: 'sess-awaiting',
          senderId: 'c-1',
          senderRole: 'FREE',
          content: 'Anyone there?',
          createdAt: '2026-12-22T09:00:00Z',
        },
      ],
    });
    const repliedSession = makeSession({
      id: 'sess-replied',
      status: 'ACTIVE',
      users: [makeCustomer({ id: 'c-2', name: 'Merdan Orazow' })],
      messages: [
        {
          type: 'message',
          sessionId: 'sess-replied',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'Yes, how can I help?',
          createdAt: '2026-12-22T09:05:00Z',
        },
      ],
    });
    mockChatContext.sessions = [awaitingSession, repliedSession];

    renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    expect(screen.getAllByText('Awaiting reply')).toHaveLength(1);
  });

  it('renders initials avatar, online dot, contact details, and selects session on click', async () => {
    const user = userEvent.setup();
    const onSelectSession = vi.fn();
    const onlineSession = makeSession({
      id: 'sess-online',
      status: 'ACTIVE',
      users: [
        makeCustomer({
          id: 'c-online',
          name: 'Aman Berdiyew',
          email: 'aman@example.com',
          phoneNumber: '+99362111222',
        }),
      ],
    });
    mockChatContext.sessions = [onlineSession];
    mockChatContext.onlineUserIds = new Set(['c-online']);

    renderWithProviders(createElement(ChatSessionList, { onSelectSession }));

    expect(screen.getByText('AB')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Online' })).toBeInTheDocument();
    expect(
      screen.getByText(/aman@example\.com.*\+99362111222/),
    ).toBeInTheDocument();

    await user.click(screen.getByText('Aman Berdiyew'));
    expect(onSelectSession).toHaveBeenCalledWith(onlineSession);
  });

  it('shows centred empty state when a tab has no sessions', () => {
    mockChatContext.sessions = [];

    renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    expect(screen.getByText('No active chats')).toBeInTheDocument();
  });

  it('pins the staff group above the tabs, excludes it from tab counts, and stays visible across tabs', async () => {
    const user = userEvent.setup();
    const onSelectSession = vi.fn();
    const groupSession = makeStaffGroupSession();
    const openSession = makeSession({
      id: 'sess-open',
      status: 'ACTIVE',
      users: [makeCustomer({ id: 'c-open', name: 'Aman Berdiyew' })],
    });
    const closedSession = makeSession({
      id: 'sess-closed',
      status: 'CLOSED',
      users: [makeCustomer({ id: 'c-closed', name: 'Selbi Annayewa' })],
    });
    mockChatContext.sessions = [groupSession, openSession, closedSession];

    renderWithProviders(createElement(ChatSessionList, { onSelectSession }));

    const openTab = screen.getByRole('tab', { name: /Open/ });
    const closedTab = screen.getByRole('tab', { name: /Closed/ });
    expect(openTab).toHaveTextContent('1');
    expect(closedTab).toHaveTextContent('1');

    const groupTitle = screen.getByText('Admin chat');
    expect(groupTitle).toBeInTheDocument();
    expect(screen.getByText('Merdan: Order #42 is ready')).toBeInTheDocument();

    // Pinned row appears before the tablist in DOM order
    const tablist = screen.getByRole('tablist');
    expect(groupTitle.compareDocumentPosition(tablist)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    // Still visible on Closed tab
    await user.click(closedTab);
    expect(screen.getByText('Admin chat')).toBeInTheDocument();
    expect(screen.getByText('Selbi Annayewa')).toBeInTheDocument();

    await user.click(screen.getByText('Admin chat'));
    expect(onSelectSession).toHaveBeenCalledWith(groupSession);
  });

  it('formats own staff group message with You prefix and shows unread pill capped at 99+', () => {
    const groupSession = makeStaffGroupSession({
      messages: [
        {
          type: 'message',
          sessionId: STAFF_GROUP_SESSION_ID,
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          senderName: 'Admin User',
          content: 'On it',
          createdAt: '2026-12-22T09:30:00Z',
        },
      ],
    });
    mockChatContext.sessions = [groupSession];
    mockNotificationContext.notifications = [
      makeNotification({ id: 'n-1' }),
      makeNotification({ id: 'n-2' }),
      makeNotification({ id: 'n-read', isRead: true }),
      makeNotification({ id: 'n-other-session', sessionId: 'sess-1' }),
      makeNotification({ id: 'n-other-type', type: 'ORDER_STATUS_UPDATE' }),
    ];

    const { rerender } = renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    expect(screen.getByText('You: On it')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.queryByText('Awaiting reply')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('img', { name: 'Online' }),
    ).not.toBeInTheDocument();

    // 105 unread notifications -> 99+
    mockNotificationContext.notifications = Array.from(
      { length: 105 },
      (_, idx) => makeNotification({ id: `n-${idx}` }),
    );
    rerender(createElement(ChatSessionList, { onSelectSession: vi.fn() }));
    expect(screen.getByText('99+')).toBeInTheDocument();

    // 0 unread -> pill hidden
    mockNotificationContext.notifications = [];
    rerender(createElement(ChatSessionList, { onSelectSession: vi.fn() }));
    expect(screen.queryByText('99+')).not.toBeInTheDocument();
  });

  it('omits the pinned row when the API did not return the group session', () => {
    mockChatContext.sessions = [makeSession()];

    renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    expect(screen.queryByText('Admin chat')).not.toBeInTheDocument();
  });

  it('hides the awaiting reply badge when the last customer message is marked as answered', () => {
    const markedSession = makeSession({
      id: 'sess-marked',
      status: 'ACTIVE',
      users: [makeCustomer({ id: 'c-1', name: 'Aman Berdiyew' })],
      messages: [
        {
          type: 'message',
          id: 'm1',
          sessionId: 'sess-marked',
          senderId: 'c-1',
          senderRole: 'FREE',
          content: 'Thanks!',
          isRead: true,
          createdAt: '2026-12-22T09:00:00Z',
        },
      ],
    });
    mockChatContext.sessions = [markedSession];

    renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    expect(screen.queryByText('Awaiting reply')).not.toBeInTheDocument();
  });
});
