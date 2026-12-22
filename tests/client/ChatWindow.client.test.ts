// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import type { ChatMessage, ChatSession } from '@/pages/lib/types';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockUseChatContext = vi.fn();
vi.mock('@/pages/lib/ChatContext', () => ({
  useChatContext: () => mockUseChatContext(),
}));

const mockUseUserContext = vi.fn();
vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => mockUseUserContext(),
}));

const mockPromptNotifications = vi.fn();
vi.mock('@/pages/components/NotificationPrompt', () => ({
  useNotificationPrompt: () => ({
    promptNotifications: mockPromptNotifications,
  }),
}));

// eslint-disable-next-line import/first
import ChatWindow from '@/pages/components/chat/ChatWindow';
// eslint-disable-next-line import/first
import { renderWithProviders } from './helpers/renderWithProviders';

const makeSession = (
  status: ChatSession['status'] = 'ACTIVE',
): ChatSession => ({
  id: 'session-1',
  status,
  createdAt: '2026-12-22T10:00:00.000Z',
  updatedAt: '2026-12-22T10:00:00.000Z',
});

const makeMessage = (overrides: Partial<ChatMessage> = {}): ChatMessage => ({
  type: 'message',
  sessionId: 'session-1',
  senderId: 'user-1',
  senderRole: 'FREE',
  content: 'Hello support',
  messageId: 'm1',
  date: '2026-12-22T10:00:00.000Z',
  status: 'sent',
  ...overrides,
});

const baseChatContext = () => ({
  messages: [makeMessage()],
  currentSession: makeSession('ACTIVE'),
  isConnected: true,
  sendMessage: vi.fn(),
  retryMessage: vi.fn(),
  loadOlder: vi.fn(),
  hasOlder: false,
  isLoadingOlder: false,
});

describe('ChatWindow', () => {
  beforeEach(() => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'user-1', grade: 'FREE', name: 'Customer' },
    });
    mockUseChatContext.mockReturnValue(baseChatContext());
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders messages in a log region', () => {
    renderWithProviders(createElement(ChatWindow));

    const log = screen.getByRole('log', { name: enMessages.chatMessagesLabel });
    expect(log).toBeInTheDocument();
    expect(log).toHaveTextContent('Hello support');
  });

  it('closed session keeps transcript and offers a new conversation to customers', async () => {
    const user = userEvent.setup();
    const onStartNew = vi.fn();

    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      currentSession: makeSession('CLOSED'),
      messages: [makeMessage({ content: 'Previous order question' })],
    });

    renderWithProviders(createElement(ChatWindow, { onStartNew }));

    expect(screen.getByText('Previous order question')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByText(enMessages.chatSessionClosed)).toBeInTheDocument();

    const startNewButton = screen.getByRole('button', {
      name: enMessages.chatStartNewConversation,
    });
    await user.click(startNewButton);

    expect(onStartNew).toHaveBeenCalledTimes(1);
  });

  it('admin sees read-only note on closed session', () => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN', name: 'Admin' },
    });
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      currentSession: makeSession('CLOSED'),
      messages: [makeMessage({ content: 'Archived message' })],
    });

    renderWithProviders(createElement(ChatWindow, { onStartNew: vi.fn() }));

    expect(screen.getByText('Archived message')).toBeInTheDocument();
    expect(screen.getByText(enMessages.chatReadOnlyMode)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: enMessages.chatStartNewConversation,
      }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('composer enabled while disconnected on an open session', () => {
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      isConnected: false,
      currentSession: makeSession('ACTIVE'),
    });

    renderWithProviders(createElement(ChatWindow));

    expect(screen.getByRole('textbox')).not.toBeDisabled();
  });

  it('shows new-messages pill when scrolled up and an incoming message arrives', async () => {
    const user = userEvent.setup();
    const initialMsg = makeMessage({
      messageId: 'm1',
      content: 'First message',
    });
    const ctx = {
      ...baseChatContext(),
      messages: [initialMsg],
    };
    mockUseChatContext.mockReturnValue(ctx);

    const { rerender } = renderWithProviders(createElement(ChatWindow));
    const log = screen.getByRole('log', { name: enMessages.chatMessagesLabel });

    Object.defineProperty(log, 'scrollHeight', {
      value: 1000,
      configurable: true,
    });
    Object.defineProperty(log, 'clientHeight', {
      value: 400,
      configurable: true,
    });
    Object.defineProperty(log, 'scrollTop', {
      value: 100,
      writable: true,
      configurable: true,
    });
    fireEvent.scroll(log);

    mockUseChatContext.mockReturnValue({
      ...ctx,
      messages: [
        initialMsg,
        makeMessage({
          messageId: 'm2',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'New reply from support',
          date: '2026-12-22T10:05:00.000Z',
        }),
      ],
    });
    rerender(createElement(ChatWindow));

    const pill = screen.getByRole('button', {
      name: enMessages.chatScrollToLatest,
    });
    expect(pill).toBeInTheDocument();
    expect(pill).toHaveTextContent('1');

    await user.click(pill);
    expect(
      screen.queryByRole('button', { name: enMessages.chatScrollToLatest }),
    ).not.toBeInTheDocument();
  });

  it('triggers loadOlder when scrolled near the top and hasOlder is true', () => {
    const loadOlder = vi.fn();
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      hasOlder: true,
      isLoadingOlder: false,
      loadOlder,
    });

    renderWithProviders(createElement(ChatWindow));
    const log = screen.getByRole('log', { name: enMessages.chatMessagesLabel });

    Object.defineProperty(log, 'scrollHeight', {
      value: 1000,
      configurable: true,
    });
    Object.defineProperty(log, 'clientHeight', {
      value: 400,
      configurable: true,
    });
    Object.defineProperty(log, 'scrollTop', {
      value: 50,
      writable: true,
      configurable: true,
    });
    fireEvent.scroll(log);

    expect(loadOlder).toHaveBeenCalledTimes(1);
  });

  it('preserves scroll position on prepend after an appended message while scrolled up', () => {
    const existingMsg = makeMessage({
      messageId: 'm2',
      content: 'Existing message',
      date: '2026-12-22T10:02:00.000Z',
    });
    const ctx = {
      ...baseChatContext(),
      messages: [existingMsg],
    };
    mockUseChatContext.mockReturnValue(ctx);

    const { rerender } = renderWithProviders(createElement(ChatWindow));
    const log = screen.getByRole('log', { name: enMessages.chatMessagesLabel });

    let currentScrollHeight = 1000;
    Object.defineProperty(log, 'scrollHeight', {
      get: () => currentScrollHeight,
      configurable: true,
    });
    Object.defineProperty(log, 'clientHeight', {
      value: 400,
      configurable: true,
    });
    Object.defineProperty(log, 'scrollTop', {
      value: 100,
      writable: true,
      configurable: true,
    });
    fireEvent.scroll(log);

    // (a) Append an incoming message at the bottom while scrolled up (+150px)
    const appendedMsg = makeMessage({
      messageId: 'm3',
      senderId: 'admin-1',
      senderRole: 'ADMIN',
      content: 'New incoming message',
      date: '2026-12-22T10:05:00.000Z',
    });
    currentScrollHeight = 1150;
    mockUseChatContext.mockReturnValue({
      ...ctx,
      messages: [existingMsg, appendedMsg],
    });
    rerender(createElement(ChatWindow));

    expect(log.scrollTop).toBe(100);
    const distBeforePrepend = currentScrollHeight - log.scrollTop;
    expect(distBeforePrepend).toBe(1050);

    // (b) Prepend an older page at the top (+400px)
    const olderMsg = makeMessage({
      messageId: 'm1',
      content: 'Older message',
      date: '2026-12-22T09:50:00.000Z',
    });
    const newScrollHeight = 1550;
    currentScrollHeight = newScrollHeight;
    mockUseChatContext.mockReturnValue({
      ...ctx,
      messages: [olderMsg, existingMsg, appendedMsg],
    });
    rerender(createElement(ChatWindow));

    expect(log.scrollTop).toBe(newScrollHeight - distBeforePrepend);
  });

  it('prompts notifications on unmount after a customer sends a message', async () => {
    const user = userEvent.setup();
    const sendMessage = vi.fn();
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      sendMessage,
    });

    const { unmount } = renderWithProviders(createElement(ChatWindow));

    const field = screen.getByRole('textbox');
    await user.type(field, 'Can you help?');
    await user.keyboard('{Enter}');

    expect(sendMessage).toHaveBeenCalledWith('Can you help?');
    unmount();
    expect(mockPromptNotifications).toHaveBeenCalledWith('chat');
  });

  it('in admin view tints another admin bubble with sender name and keeps customer bubble white', () => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN', name: 'Me' },
    });
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      messages: [
        makeMessage({
          messageId: 'm1',
          senderId: 'cust-1',
          senderRole: 'FREE',
          senderName: 'Customer',
          content: 'Customer question',
          date: '2026-12-22T10:00:00.000Z',
        }),
        makeMessage({
          messageId: 'm2',
          senderId: 'admin-2',
          senderRole: 'ADMIN',
          senderName: 'Aman',
          content: 'Teammate reply',
          date: '2026-12-22T10:01:00.000Z',
        }),
      ],
    });

    renderWithProviders(createElement(ChatWindow));

    const customerBubble = screen.getByText('Customer question').parentElement;
    expect(customerBubble).toHaveStyle({
      backgroundColor: 'rgb(255, 255, 255)',
    });

    const adminBubble = screen.getByText('Teammate reply').parentElement;
    expect(adminBubble).toHaveStyle({
      backgroundColor: 'rgb(227, 224, 247)',
    });
    expect(screen.getByText('Aman')).toBeInTheDocument();
  });
});
