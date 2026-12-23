// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import CustomerChat from '@/pages/components/chat/CustomerChat';
import { useChatContext } from '@/pages/lib/ChatContext';
import { SUPPORT_PHONES } from '@/pages/lib/constants';
import type { ChatSession } from '@/pages/lib/types';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const userState = vi.hoisted(() => ({
  user: { id: 'cust-1', grade: 'FREE', name: 'Customer' } as {
    id: string;
    grade: string;
    name: string;
  } | null,
  isLoading: false,
  accessToken: 'tok-cust',
}));
const mockMarkSessionAsRead = vi.hoisted(() =>
  vi.fn().mockResolvedValue(undefined),
);

vi.mock('@/pages/lib/ChatContext', () => ({ useChatContext: vi.fn() }));
vi.mock('@/pages/lib/NotificationContext', () => ({
  useNotificationContext: () => ({
    markSessionAsRead: mockMarkSessionAsRead,
  }),
}));
vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => userState,
}));
vi.mock('@/pages/lib/hooks/useChatHeaderPresence', () => ({
  useChatHeaderPresence: () => ({
    inSession: true,
    showPresence: true,
    online: true,
    statusLabel: 'Online',
    title: 'Customer Support',
  }),
}));
vi.mock('@/pages/lib/hooks/useSessionClosedNotice', () => ({
  useSessionClosedNotice: () => ({ open: false, close: vi.fn() }),
}));
vi.mock('@/pages/components/chat/ChatWindow', async () => {
  const react = await vi.importActual<typeof import('react')>('react');
  const MockChatWindow = ({ onStartNew }: { onStartNew?: () => void }) =>
    react.createElement(
      'div',
      { 'data-testid': 'chat-window' },
      'WINDOW',
      onStartNew
        ? react.createElement(
            'button',
            { type: 'button', onClick: onStartNew },
            'start-new',
          )
        : null,
    );
  MockChatWindow.displayName = 'MockChatWindow';
  return { default: MockChatWindow };
});

const makeSession = (
  id: string,
  status: ChatSession['status'] = 'ACTIVE',
): ChatSession => ({
  id,
  status,
  createdAt: '2026-12-22T10:00:00.000Z',
  updatedAt: '2026-12-22T10:00:00.000Z',
});

const mockChatCtx = (overrides: Record<string, unknown> = {}) =>
  vi.mocked(useChatContext).mockReturnValue({
    isConnected: true,
    currentSession: undefined,
    createSession: vi.fn(),
    setCurrentSession: vi.fn(),
    loadSessions: vi.fn().mockResolvedValue([]),
    loadMessages: vi.fn(),
    sessions: [],
    joinSession: vi.fn().mockResolvedValue(true),
    messages: [],
    ...overrides,
  } as never);

describe('CustomerChat', () => {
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
    userState.user = { id: 'cust-1', grade: 'FREE', name: 'Customer' };
    userState.isLoading = false;
    mockMarkSessionAsRead.mockClear();
    setVisibility('visible');
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalVisibilityDescriptor) {
      Object.defineProperty(
        document,
        'visibilityState',
        originalVisibilityDescriptor,
      );
    }
    vi.clearAllMocks();
  });

  it('renders header phone link and optional back and close buttons', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const onClose = vi.fn();
    mockChatCtx({
      currentSession: makeSession('s1'),
      sessions: [makeSession('s1')],
    });

    renderWithProviders(createElement(CustomerChat, { onBack, onClose }), {
      locale: 'en',
    });

    const phoneLink = screen.getByRole('link', {
      name: SUPPORT_PHONES[0].display,
    });
    expect(phoneLink).toHaveAttribute('href', `tel:${SUPPORT_PHONES[0].dial}`);

    await user.click(screen.getByRole('button', { name: enMessages.chatBack }));
    expect(onBack).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: enMessages.close }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('auto-selects the first session and loads messages even without onSessionChange', () => {
    const session = makeSession('s1');
    const setCurrentSession = vi.fn();
    const loadMessages = vi.fn();
    const loadSessions = vi.fn().mockResolvedValue([session]);

    mockChatCtx({
      sessions: [session],
      currentSession: undefined,
      setCurrentSession,
      loadMessages,
      loadSessions,
    });

    renderWithProviders(createElement(CustomerChat), { locale: 'en' });

    expect(loadSessions).toHaveBeenCalled();
    expect(setCurrentSession).toHaveBeenCalledWith(session);
    expect(loadMessages).toHaveBeenCalledWith('s1');
  });

  it('shows start view when no session exists and starts a chat on click', async () => {
    const user = userEvent.setup();
    const created = makeSession('s-new');
    const createSession = vi.fn().mockResolvedValue(created);
    const onSessionChange = vi.fn();

    mockChatCtx({
      sessions: [],
      currentSession: undefined,
      createSession,
    });

    renderWithProviders(createElement(CustomerChat, { onSessionChange }), {
      locale: 'en',
    });

    await user.click(
      screen.getByRole('button', { name: enMessages.chatStartChatButton }),
    );
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(onSessionChange).toHaveBeenCalledWith('s-new');
  });

  it('shows unavailable error when requestedSessionId is missing', async () => {
    mockChatCtx({
      sessions: [],
      loadSessions: vi.fn().mockResolvedValue([]),
    });

    renderWithProviders(
      createElement(CustomerChat, { requestedSessionId: 'missing' }),
      { locale: 'en' },
    );

    await waitFor(() => {
      expect(
        screen.getByText(enMessages.chatSessionUnavailable),
      ).toBeInTheDocument();
    });
  });

  it('keeps the new session after starting a chat from a closed one without onSessionChange', async () => {
    const user = userEvent.setup();
    const closedSession = makeSession('s-closed', 'CLOSED');
    const newSession = makeSession('s-new', 'ACTIVE');
    const joinSession = vi.fn().mockResolvedValue(true);
    const createSession = vi.fn().mockResolvedValue(newSession);

    mockChatCtx({
      currentSession: closedSession,
      sessions: [],
      joinSession,
      createSession,
    });

    const { rerender } = renderWithProviders(
      createElement(CustomerChat, { requestedSessionId: 's-closed' }),
      { locale: 'en' },
    );

    await user.click(screen.getByRole('button', { name: 'start-new' }));
    expect(createSession).toHaveBeenCalledTimes(1);

    // Simulate ChatContext updating sessions and currentSession while the popup
    // still holds the old requestedSessionId (no onSessionChange).
    mockChatCtx({
      currentSession: newSession,
      sessions: [newSession],
      joinSession,
      createSession,
    });
    rerender(createElement(CustomerChat, { requestedSessionId: 's-closed' }));

    expect(joinSession).not.toHaveBeenCalled();
    expect(screen.getByTestId('chat-window')).toBeInTheDocument();
    expect(screen.queryByText(enMessages.chatSessionUnavailable)).toBeNull();
  });

  it('debounces markSessionAsRead for incoming messages while visible and ignores own messages', () => {
    vi.useFakeTimers();
    const session = makeSession('s1');

    mockChatCtx({
      currentSession: session,
      sessions: [session],
      messages: [],
    });
    const { rerender } = renderWithProviders(createElement(CustomerChat), {
      locale: 'en',
    });

    // Immediate mark-read on session open
    expect(mockMarkSessionAsRead).toHaveBeenCalledTimes(1);
    mockMarkSessionAsRead.mockClear();

    // Own message is ignored
    mockChatCtx({
      currentSession: session,
      sessions: [session],
      messages: [
        {
          type: 'message',
          sessionId: 's1',
          messageId: 'm-mine',
          senderId: 'cust-1',
          senderRole: 'FREE',
          content: 'Hello',
        },
      ],
    });
    rerender(createElement(CustomerChat));
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(mockMarkSessionAsRead).not.toHaveBeenCalled();

    // Incoming reply from support marks read after 1000ms
    mockChatCtx({
      currentSession: session,
      sessions: [session],
      messages: [
        {
          type: 'message',
          sessionId: 's1',
          messageId: 'm-reply',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'How can we help?',
        },
      ],
    });
    rerender(createElement(CustomerChat));
    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(mockMarkSessionAsRead).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(mockMarkSessionAsRead).toHaveBeenCalledTimes(1);
    expect(mockMarkSessionAsRead).toHaveBeenCalledWith('s1');
  });
});
