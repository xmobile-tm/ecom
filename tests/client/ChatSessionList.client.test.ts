// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import { STAFF_GROUP_SESSION_ID } from '@/lib/staffGroupChat';
import ChatSessionList from '@/pages/components/chat/ChatSessionList';
import type {
  ChatSession,
  InAppNotification,
  ProtectedUser,
} from '@/pages/lib/types';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const mockCustomerUser: ProtectedUser = {
  id: 'cust-self',
  name: 'Regular Customer',
  email: 'customer@example.com',
  phoneNumber: '+99362000000',
  grade: 'FREE',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
} as ProtectedUser;

const mockUserContext: { user: ProtectedUser | null; accessToken: string } = {
  user: mockAdminUser,
  accessToken: 'tok-admin',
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
    updatedAt: '2026-12-22T09:30:00Z',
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
  const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(
    document,
    'visibilityState',
  );

  const setVisibility = (state: 'visible' | 'hidden') => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => state,
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockChatContext.sessions = [];
    mockChatContext.loadSessions = mockLoadSessions;
    mockChatContext.onlineUserIds = new Set();
    mockNotificationContext.notifications = [];
    mockUserContext.user = mockAdminUser;
    mockUserContext.accessToken = 'tok-admin';
    setVisibility('visible');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          data: {
            sessions: [] as ChatSession[],
            nextCursor: null as string | null,
          },
        }),
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    if (originalVisibilityDescriptor) {
      Object.defineProperty(
        document,
        'visibilityState',
        originalVisibilityDescriptor,
      );
    }
  });

  it('switches between open and closed with chips and loads closed chats lazily without a count on the closed chip', async () => {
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
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        data: { sessions: [closedSession], nextCursor: null as string | null },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    mockChatContext.sessions = [openSession];

    renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    const openTab = screen.getByRole('tab', { name: /Open/ });
    const closedTab = screen.getByRole('tab', { name: /Closed/ });

    expect(openTab).toHaveAttribute('aria-selected', 'true');
    expect(closedTab).toHaveAttribute('aria-selected', 'false');
    expect(closedTab).toHaveTextContent(enMessages.chatClosedChats);
    expect(closedTab.textContent).toBe(enMessages.chatClosedChats);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText('Aman Berdiyew')).toBeInTheDocument();
    expect(screen.queryByText('Selbi Annayewa')).not.toBeInTheDocument();

    await user.click(closedTab);

    expect(openTab).toHaveAttribute('aria-selected', 'false');
    expect(closedTab).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('Selbi Annayewa')).toBeInTheDocument();
    expect(screen.queryByText('Aman Berdiyew')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/chat/session?status=CLOSED'),
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('labels sessions awaiting reply and sorts awaiting tab longest-waiting first', async () => {
    const user = userEvent.setup();
    const newerWaiting = makeSession({
      id: 'sess-new-wait',
      status: 'ACTIVE',
      users: [makeCustomer({ id: 'c-new', name: 'Newer Customer' })],
      messages: [
        {
          type: 'message',
          sessionId: 'sess-new-wait',
          senderId: 'c-new',
          senderRole: 'FREE',
          content: 'Just asked',
          createdAt: '2026-12-22T10:00:00Z',
        },
      ],
    });
    const olderWaiting = makeSession({
      id: 'sess-old-wait',
      status: 'ACTIVE',
      users: [makeCustomer({ id: 'c-old', name: 'Older Customer' })],
      messages: [
        {
          type: 'message',
          sessionId: 'sess-old-wait',
          senderId: 'c-old',
          senderRole: 'FREE',
          content: 'Waiting since morning',
          createdAt: '2026-12-22T08:00:00Z',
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
    mockChatContext.sessions = [newerWaiting, repliedSession, olderWaiting];

    renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    const list = screen.getByRole('list');
    expect(within(list).getAllByText('Awaiting reply')).toHaveLength(2);

    const awaitingTab = screen.getByRole('tab', { name: /Awaiting reply/ });
    expect(awaitingTab).toHaveTextContent('2');

    await user.click(awaitingTab);
    expect(awaitingTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText('Merdan Orazow')).not.toBeInTheDocument();

    const items = within(screen.getByRole('list')).getAllByRole('button');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Older Customer');
    expect(items[1]).toHaveTextContent('Newer Customer');
  });

  it('shows No active chats when the awaiting reply tab is empty', async () => {
    const user = userEvent.setup();
    const repliedSession = makeSession({
      id: 'sess-replied',
      status: 'ACTIVE',
      messages: [
        {
          type: 'message',
          sessionId: 'sess-replied',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'Answered',
          createdAt: '2026-12-22T09:05:00Z',
        },
      ],
    });
    mockChatContext.sessions = [repliedSession];

    renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    await user.click(screen.getByRole('tab', { name: /Awaiting reply/ }));
    expect(screen.getByText(enMessages.chatNoActiveChats)).toBeInTheDocument();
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
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          data: {
            sessions: [closedSession],
            nextCursor: null as string | null,
          },
        }),
      }),
    );
    mockChatContext.sessions = [groupSession, openSession];

    renderWithProviders(createElement(ChatSessionList, { onSelectSession }));

    const openTab = screen.getByRole('tab', { name: /Open/ });
    const awaitingTab = screen.getByRole('tab', { name: /Awaiting reply/ });
    const closedTab = screen.getByRole('tab', { name: /Closed/ });
    expect(openTab).toHaveTextContent('1');
    expect(awaitingTab).toHaveTextContent('1');
    expect(closedTab.textContent).toBe(enMessages.chatClosedChats);

    const groupTitle = screen.getByText('Admin chat');
    expect(groupTitle).toBeInTheDocument();
    expect(screen.getByText('Merdan: Order #42 is ready')).toBeInTheDocument();

    // Search field precedes pinned staff group, which precedes the tablist
    const searchInput = screen.getByRole('textbox', {
      name: enMessages.chatSearchPlaceholder,
    });
    const tablist = screen.getByRole('tablist');
    expect(searchInput.compareDocumentPosition(groupTitle)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(groupTitle.compareDocumentPosition(tablist)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    // Still visible on Closed tab
    await user.click(closedTab);
    expect(screen.getByText('Admin chat')).toBeInTheDocument();
    expect(await screen.findByText('Selbi Annayewa')).toBeInTheDocument();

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
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('img', { name: 'Online' }),
    ).not.toBeInTheDocument();

    mockNotificationContext.notifications = Array.from(
      { length: 105 },
      (_, idx) => makeNotification({ id: `n-${idx}` }),
    );
    rerender(createElement(ChatSessionList, { onSelectSession: vi.fn() }));
    expect(screen.getByText('99+')).toBeInTheDocument();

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

    const list = screen.getByRole('list');
    expect(within(list).queryByText('Awaiting reply')).not.toBeInTheDocument();
  });

  it('polls every 60s only while visible and always calls the latest loadSessions', () => {
    vi.useFakeTimers();
    const initialLoad = vi.fn();
    const updatedLoad = vi.fn();
    mockChatContext.loadSessions = initialLoad;

    const { rerender } = renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    expect(initialLoad).toHaveBeenCalledTimes(1);

    // 10s should no longer trigger a reload
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(initialLoad).toHaveBeenCalledTimes(1);

    // Swap loadSessions and hide tab -> 60s should NOT poll
    mockChatContext.loadSessions = updatedLoad;
    rerender(createElement(ChatSessionList, { onSelectSession: vi.fn() }));

    setVisibility('hidden');
    act(() => {
      vi.advanceTimersByTime(60000);
    });
    expect(initialLoad).toHaveBeenCalledTimes(1);
    expect(updatedLoad).not.toHaveBeenCalled();

    // Make visible again -> 60s calls the latest loadSessions
    setVisibility('visible');
    act(() => {
      vi.advanceTimersByTime(60000);
    });
    expect(initialLoad).toHaveBeenCalledTimes(1);
    expect(updatedLoad).toHaveBeenCalledTimes(1);
  });

  it('debounces staff search, hides staff group and chips, renders match snippet, and clears on X', async () => {
    vi.useFakeTimers();
    const groupSession = makeStaffGroupSession();
    const openSession = makeSession({
      id: 'sess-open',
      users: [makeCustomer({ id: 'c-open', name: 'Open Customer' })],
    });
    const matchedSession = makeSession({
      id: 'sess-match',
      status: 'CLOSED',
      users: [makeCustomer({ id: 'c-match', name: 'Matched Customer' })],
      match: 'Found in message history',
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        data: { sessions: [matchedSession] },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    mockChatContext.sessions = [groupSession, openSession];

    renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    const input = screen.getByRole('textbox', {
      name: enMessages.chatSearchPlaceholder,
    });
    expect(input).toHaveAttribute('maxlength', '100');
    expect(input).toHaveStyle({ fontSize: '16px' });
    expect(
      screen.queryByRole('button', { name: enMessages.close }),
    ).not.toBeInTheDocument();

    // 1 trimmed character does not trigger search
    fireEvent.change(input, { target: { value: 'a ' } });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole('tablist')).toBeInTheDocument();
    expect(screen.getByText('Admin chat')).toBeInTheDocument();

    // 2+ characters activates search after 350ms debounce
    fireEvent.change(input, { target: { value: 'found' } });
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByText('Admin chat')).not.toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(349);
    });
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/chat/session?q=found'),
      expect.objectContaining({ method: 'GET' }),
    );
    expect(screen.getByText('Matched Customer')).toBeInTheDocument();
    expect(screen.getByText('Found in message history')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();

    // Clear button restores staff group and chips
    fireEvent.click(screen.getByRole('button', { name: enMessages.close }));
    expect(input).toHaveValue('');
    expect(screen.getByRole('tablist')).toBeInTheDocument();
    expect(screen.getByText('Admin chat')).toBeInTheDocument();
  });

  it('ignores out-of-order search responses and keeps previous results while loading', async () => {
    vi.useFakeTimers();
    let resolveFirst!: (value: unknown) => void;
    let resolveSecond!: (value: unknown) => void;
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const firstResult = makeSession({
      id: 'sess-first',
      users: [makeCustomer({ id: 'c-1', name: 'First Match' })],
      match: 'first snippet',
    });
    const secondResult = makeSession({
      id: 'sess-second',
      users: [makeCustomer({ id: 'c-2', name: 'Second Match' })],
      match: 'second snippet',
    });

    renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    const input = screen.getByRole('textbox', {
      name: enMessages.chatSearchPlaceholder,
    });

    fireEvent.change(input, { target: { value: 'am' } });
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.change(input, { target: { value: 'ama' } });
    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Second request resolves first
    await act(async () => {
      resolveSecond({
        ok: true,
        json: async () => ({
          success: true,
          data: { sessions: [secondResult] },
        }),
      });
    });
    expect(screen.getByText('Second Match')).toBeInTheDocument();

    // First (stale) request resolves later -> ignored
    await act(async () => {
      resolveFirst({
        ok: true,
        json: async () => ({
          success: true,
          data: { sessions: [firstResult] },
        }),
      });
    });
    expect(screen.getByText('Second Match')).toBeInTheDocument();
    expect(screen.queryByText('First Match')).not.toBeInTheDocument();

    // Typing a third query keeps Second Match visible while loading
    fetchMock.mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.change(input, { target: { value: 'aman' } });
    expect(screen.getByText('Second Match')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('treats search errors as no results', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')));

    renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    const input = screen.getByRole('textbox', {
      name: enMessages.chatSearchPlaceholder,
    });
    fireEvent.change(input, { target: { value: 'errorcase' } });
    await act(async () => {
      vi.advanceTimersByTime(350);
    });

    expect(
      screen.getByText(enMessages.chatNoSearchResults),
    ).toBeInTheDocument();
  });

  it('paginates closed chats on scroll within 200px, deduplicates ids, avoids parallel requests, and reloads on tab reopen', async () => {
    const user = userEvent.setup();
    const closed1 = makeSession({
      id: 'closed-1',
      status: 'CLOSED',
      users: [makeCustomer({ id: 'c1', name: 'Closed One' })],
    });
    const closed2 = makeSession({
      id: 'closed-2',
      status: 'CLOSED',
      users: [makeCustomer({ id: 'c2', name: 'Closed Two' })],
    });

    let resolvePage2!: (value: unknown) => void;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          data: { sessions: [closed1], nextCursor: 'closed-1' },
        }),
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePage2 = resolve;
          }),
      )
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          data: { sessions: [closed1], nextCursor: null as string | null },
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    await user.click(screen.getByRole('tab', { name: /Closed/ }));
    expect(await screen.findByText('Closed One')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const listEl = screen.getByRole('list');
    const scrollBox = listEl.parentElement as HTMLDivElement;
    Object.defineProperty(scrollBox, 'scrollHeight', {
      configurable: true,
      value: 1000,
    });
    Object.defineProperty(scrollBox, 'clientHeight', {
      configurable: true,
      value: 400,
    });

    // Not near bottom yet (remaining = 300 > 200) -> no fetch
    Object.defineProperty(scrollBox, 'scrollTop', {
      configurable: true,
      value: 300,
    });
    fireEvent.scroll(scrollBox);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Within 200px of bottom (remaining = 150 <= 200) -> fetches page 2 once
    Object.defineProperty(scrollBox, 'scrollTop', {
      configurable: true,
      value: 450,
    });
    fireEvent.scroll(scrollBox);
    fireEvent.scroll(scrollBox); // parallel scroll ignored while in flight
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.stringContaining('status=CLOSED&cursor=closed-1'),
      expect.objectContaining({ method: 'GET' }),
    );
    expect(screen.getByRole('progressbar')).toBeInTheDocument();

    // Page 2 returns duplicate closed-1 plus closed-2
    await act(async () => {
      resolvePage2({
        ok: true,
        json: async () => ({
          success: true,
          data: {
            sessions: [closed1, closed2],
            nextCursor: null as string | null,
          },
        }),
      });
    });

    expect(screen.getAllByText('Closed One')).toHaveLength(1);
    expect(screen.getByText('Closed Two')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();

    // Switching away and reopening reloads from the start (no cursor)
    await user.click(screen.getByRole('tab', { name: /Open/ }));
    await user.click(screen.getByRole('tab', { name: /Closed/ }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });
    expect(fetchMock.mock.calls[2][0]).toContain('status=CLOSED');
    expect(fetchMock.mock.calls[2][0]).not.toContain('cursor=');
  });

  it('keeps the customer view unchanged without search, awaiting reply, or closed tabs', () => {
    mockUserContext.user = mockCustomerUser;
    mockChatContext.sessions = [makeSession()];

    renderWithProviders(
      createElement(ChatSessionList, { onSelectSession: vi.fn() }),
    );

    expect(
      screen.queryByRole('textbox', {
        name: enMessages.chatSearchPlaceholder,
      }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(1);
    expect(screen.getByRole('tab', { name: /Open/ })).toBeInTheDocument();
    expect(
      screen.queryByRole('tab', { name: /Awaiting reply/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('tab', { name: /Closed/ }),
    ).not.toBeInTheDocument();
  });
});
