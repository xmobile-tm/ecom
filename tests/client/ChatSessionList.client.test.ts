// @vitest-environment jsdom

import ChatSessionList from '@/pages/components/chat/ChatSessionList';
import type { ChatSession, ProtectedUser } from '@/pages/lib/types';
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

describe('ChatSessionList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockChatContext.sessions = [];
    mockChatContext.onlineUserIds = new Set();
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
});
