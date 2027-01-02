// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import type {
  ChatMessage,
  ChatOrderRef,
  ChatProductRef,
  ChatSession,
} from '@/pages/lib/types';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, createRef } from 'react';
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
import ChatWindow, {
  type ChatWindowHandle,
} from '@/pages/components/chat/ChatWindow';
// eslint-disable-next-line import/first
import { getChatDraft, setChatDraft } from '@/pages/lib/chatDrafts';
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
  loadMessages: vi.fn(),
  hasOlder: false,
  isLoadingOlder: false,
});

describe('ChatWindow', () => {
  beforeEach(() => {
    localStorage.clear();
    mockUseUserContext.mockReturnValue({
      user: { id: 'user-1', grade: 'FREE', name: 'Customer' },
    });
    mockUseChatContext.mockReturnValue(baseChatContext());
  });

  afterEach(() => {
    localStorage.clear();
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

  it('customer never sees a staff name in a quote and gets customer order links', () => {
    const order: ChatOrderRef = {
      id: 'ord-77',
      orderNumber: '7700',
      status: 'ON_THE_WAY',
      totalPrice: '120',
      createdAt: '2026-12-20T10:00:00.000Z',
      productNames: [JSON.stringify({ en: 'Earbuds', tk: 'Earbuds' })],
    };

    mockUseUserContext.mockReturnValue({
      user: { id: 'user-1', grade: 'FREE', name: 'Customer' },
      accessToken: 'tok-cust',
    });
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      messages: [
        makeMessage({
          messageId: 'm1',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'Sure, checking it now',
          replyToId: 'm0',
          replyTo: {
            messageId: 'm0',
            senderId: 'admin-2',
            senderRole: 'ADMIN',
            senderName: 'SecretStaffName',
            content: 'Staff internal reply',
          },
          orderId: order.id,
          order,
        }),
        makeMessage({
          messageId: 'm2',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'Got your message',
          replyToId: 'm-own',
          replyTo: {
            messageId: 'm-own',
            senderId: 'user-1',
            senderRole: 'FREE',
            content: 'My own earlier question',
          },
          date: '2026-12-22T10:02:00.000Z',
        }),
      ],
    });

    renderWithProviders(createElement(ChatWindow), { locale: 'en' });

    expect(screen.queryByText('SecretStaffName')).not.toBeInTheDocument();
    expect(
      screen.getByText(enMessages.chatCustomerSupport),
    ).toBeInTheDocument();
    expect(screen.getByText(enMessages.chatYou)).toBeInTheDocument();

    const orderLink = screen.getByRole('link', { name: /Order #7700/ });
    expect(orderLink).toHaveAttribute('href', '/orders/ord-77');
  });

  it('staff sees customer name or Guest, staff senderName, and admin order links', () => {
    const order: ChatOrderRef = {
      id: 'ord-88',
      orderNumber: '8800',
      status: 'COMPLETED',
      totalPrice: '499',
      createdAt: '2026-12-20T10:00:00.000Z',
      productNames: [JSON.stringify({ en: 'Watch', tk: 'Watch' })],
    };

    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN', name: 'Me' },
      accessToken: 'tok-admin',
    });
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      currentSession: {
        ...makeSession('ACTIVE'),
        users: [
          {
            id: 'cust-1',
            grade: 'FREE',
            name: 'Aygul',
          } as NonNullable<ChatSession['users']>[number],
        ],
      },
      messages: [
        makeMessage({
          messageId: 'm1',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'Replying to customer',
          replyToId: 'm0',
          replyTo: {
            messageId: 'm0',
            senderId: 'cust-1',
            senderRole: 'FREE',
            content: 'Customer question',
          },
          orderId: order.id,
          order,
        }),
        makeMessage({
          messageId: 'm2',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'Replying to teammate',
          replyToId: 'm-staff',
          replyTo: {
            messageId: 'm-staff',
            senderId: 'admin-2',
            senderRole: 'ADMIN',
            senderName: 'Aman',
            content: 'Teammate note',
          },
          date: '2026-12-22T10:02:00.000Z',
        }),
      ],
    });

    renderWithProviders(createElement(ChatWindow), { locale: 'en' });

    expect(screen.getByText('Aygul')).toBeInTheDocument();
    expect(screen.getByText('Aman')).toBeInTheDocument();
    const orderLink = screen.getByRole('link', { name: /Order #8800/ });
    expect(orderLink).toHaveAttribute('href', '/admin/orders/ord-88');
  });

  it('does not offer reply or attach on a closed session', () => {
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      currentSession: makeSession('CLOSED'),
      messages: [makeMessage({ messageId: 'm1', content: 'Old message' })],
    });

    renderWithProviders(createElement(ChatWindow), { locale: 'en' });

    expect(
      screen.queryByRole('button', { name: enMessages.chatReply }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: enMessages.chatAttachMention }),
    ).not.toBeInTheDocument();
  });

  it('sends refs with truncated reply preview and attached order, then clears drafts', async () => {
    const user = userEvent.setup();
    const sendMessage = vi.fn();
    const order: ChatOrderRef = {
      id: 'ord-5',
      orderNumber: '5005',
      status: 'PENDING',
      totalPrice: '89.9',
      createdAt: '2026-12-21T10:00:00.000Z',
      productNames: [JSON.stringify({ en: 'Adapter', tk: 'Adapter' })],
    };

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: [order] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const longContent = 'A'.repeat(240);
    mockUseUserContext.mockReturnValue({
      user: { id: 'user-1', grade: 'FREE', name: 'Customer' },
      accessToken: 'tok-cust',
    });
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      sendMessage,
      messages: [
        makeMessage({
          messageId: 'm-long',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          senderName: 'HiddenStaff',
          content: longContent,
        }),
      ],
    });

    renderWithProviders(createElement(ChatWindow), { locale: 'en' });

    await user.click(
      screen.getByRole('button', { name: enMessages.chatReply }),
    );
    expect(
      screen.getByText(enMessages.chatCustomerSupport),
    ).toBeInTheDocument();
    expect(screen.queryByText('HiddenStaff')).not.toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: enMessages.chatAttachMention }),
    );
    const pickBtn = await screen.findByRole('button', { name: /Order #5005/ });
    await user.click(pickBtn);

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const field = screen.getByRole('textbox');
    await user.type(field, 'About this order');
    await user.keyboard('{Enter}');

    expect(sendMessage).toHaveBeenCalledWith('About this order', {
      replyTo: {
        messageId: 'm-long',
        senderId: 'admin-1',
        senderRole: 'ADMIN',
        content: 'A'.repeat(200),
      },
      order,
    });

    // Drafts are cleared after sending
    expect(
      screen.queryByRole('button', { name: enMessages.chatCancelReply }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: enMessages.chatRemoveOrder }),
    ).not.toBeInTheDocument();

    vi.unstubAllGlobals();
  });

  it('clears typed text when switching sessions', async () => {
    const user = userEvent.setup();
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN', name: 'Admin' },
      accessToken: 'tok-admin',
    });
    const open = (id: string) =>
      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        currentSession: { ...makeSession('ACTIVE'), id },
      });

    open('session-A');
    const { rerender } = renderWithProviders(createElement(ChatWindow), {
      locale: 'en',
    });
    await user.type(screen.getByRole('textbox'), 'only for A');
    expect(screen.getByRole('textbox')).toHaveValue('only for A');

    open('session-B');
    rerender(createElement(ChatWindow));
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  it('clears reply draft, order draft and picker state when switching sessions', async () => {
    const user = userEvent.setup();
    const sendMessage = vi.fn();
    const order: ChatOrderRef = {
      id: 'ord-1',
      orderNumber: '1111',
      status: 'PENDING',
      totalPrice: '10',
      createdAt: '2026-12-21T10:00:00.000Z',
      productNames: [JSON.stringify({ en: 'Cable', tk: 'Cable' })],
    };

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: [order] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const sessionA: ChatSession = { ...makeSession('ACTIVE'), id: 'session-A' };
    const sessionB: ChatSession = { ...makeSession('ACTIVE'), id: 'session-B' };

    mockUseUserContext.mockReturnValue({
      user: { id: 'user-1', grade: 'FREE', name: 'Customer' },
      accessToken: 'tok-cust',
    });
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      currentSession: sessionA,
      sendMessage,
      messages: [makeMessage({ sessionId: 'session-A', messageId: 'mA' })],
    });

    const { rerender } = renderWithProviders(createElement(ChatWindow), {
      locale: 'en',
    });

    await user.click(
      screen.getByRole('button', { name: enMessages.chatReply }),
    );
    await user.click(
      screen.getByRole('button', { name: enMessages.chatAttachMention }),
    );
    await user.click(
      await screen.findByRole('button', { name: /Order #1111/ }),
    );

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(
      screen.getByRole('button', { name: enMessages.chatCancelReply }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: enMessages.chatRemoveOrder }),
    ).toBeInTheDocument();

    // Reopen picker, then switch to session B while picker is open
    await user.click(
      screen.getByRole('button', { name: enMessages.chatAttachMention }),
    );
    expect(await screen.findByRole('dialog')).toBeInTheDocument();

    // Switch to session B
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      currentSession: sessionB,
      sendMessage,
      messages: [makeMessage({ sessionId: 'session-B', messageId: 'mB' })],
    });
    rerender(createElement(ChatWindow));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(
      screen.queryByRole('button', { name: enMessages.chatCancelReply }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: enMessages.chatRemoveOrder }),
    ).not.toBeInTheDocument();

    const field = screen.getByRole('textbox');
    await user.type(field, 'Clean message in B');
    await user.keyboard('{Enter}');

    expect(sendMessage).toHaveBeenCalledWith('Clean message in B');

    vi.unstubAllGlobals();
  });

  it('jumps to a loaded quoted message and highlights it temporarily, and loads older pages when unloaded', async () => {
    vi.useFakeTimers();

    const loadOlder = vi.fn();
    const quotedMsg = makeMessage({
      messageId: 'm-target',
      content: 'Original target',
      date: '2026-12-22T09:00:00.000Z',
    });
    const replyMsg = makeMessage({
      messageId: 'm-reply',
      content: 'See above',
      date: '2026-12-22T10:00:00.000Z',
      replyToId: 'm-target',
      replyTo: {
        messageId: 'm-target',
        senderId: 'user-1',
        senderRole: 'FREE',
        content: 'Original target',
      },
    });

    // Initially target is NOT loaded
    const ctx = {
      ...baseChatContext(),
      messages: [replyMsg],
      hasOlder: true,
      isLoadingOlder: false,
      loadOlder,
    };
    mockUseChatContext.mockReturnValue(ctx);

    const { rerender, unmount } = renderWithProviders(
      createElement(ChatWindow),
      { locale: 'en' },
    );

    const quoteBtn = screen.getByRole('button', {
      name: /You.*Original target/,
    });
    fireEvent.click(quoteBtn);
    expect(loadOlder).toHaveBeenCalledTimes(1);

    // Page arrives containing m-target
    mockUseChatContext.mockReturnValue({
      ...ctx,
      messages: [quotedMsg, replyMsg],
      hasOlder: true,
    });
    rerender(createElement(ChatWindow));

    const log = screen.getByRole('log', { name: enMessages.chatMessagesLabel });
    const targetRow = log.querySelector('[data-message-id="m-target"]');
    expect(targetRow).toHaveAttribute('data-highlighted', 'true');
    // Should not call loadOlder again once found
    expect(loadOlder).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(1600);
    });
    expect(targetRow).not.toHaveAttribute('data-highlighted');

    unmount();
    vi.useRealTimers();
  });

  it('stops jumping after 10 older pages when target is never found', () => {
    const loadOlder = vi.fn();
    const replyMsg = makeMessage({
      messageId: 'm-reply',
      content: 'See missing',
      date: '2026-12-22T10:00:00.000Z',
      replyToId: 'm-never',
      replyTo: {
        messageId: 'm-never',
        senderId: 'user-1',
        senderRole: 'FREE',
        content: 'Never arrives',
      },
    });

    let messages = [replyMsg];
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      messages,
      hasOlder: true,
      isLoadingOlder: false,
      loadOlder,
    });

    const { rerender } = renderWithProviders(createElement(ChatWindow), {
      locale: 'en',
    });

    fireEvent.click(screen.getByRole('button', { name: /You.*Never arrives/ }));
    expect(loadOlder).toHaveBeenCalledTimes(1);

    for (let page = 1; page <= 12; page += 1) {
      messages = [
        makeMessage({
          messageId: `m-page-${page}`,
          content: `Page ${page}`,
          date: new Date(Date.UTC(2026, 11, 22, 9, 59 - page)).toISOString(),
        }),
        ...messages,
      ];
      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        messages,
        hasOlder: true,
        isLoadingOlder: false,
        loadOlder,
      });
      rerender(createElement(ChatWindow));
    }

    expect(loadOlder).toHaveBeenCalledTimes(10);
  });

  it('unmounts old session orders immediately when switching session with picker open and attaches nothing', async () => {
    const user = userEvent.setup();
    const sendMessage = vi.fn();
    const oldOrder: ChatOrderRef = {
      id: 'ord-old-sess',
      orderNumber: '4444',
      status: 'PENDING',
      totalPrice: '99',
      createdAt: '2026-12-21T10:00:00.000Z',
      productNames: [JSON.stringify({ en: 'Old Phone', tk: 'Old Phone' })],
    };

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: [oldOrder] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const sessionA: ChatSession = { ...makeSession('ACTIVE'), id: 'session-A' };
    const sessionB: ChatSession = { ...makeSession('ACTIVE'), id: 'session-B' };

    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN', name: 'Admin' },
      accessToken: 'tok-admin',
    });
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      currentSession: sessionA,
      sendMessage,
      messages: [makeMessage({ sessionId: 'session-A', messageId: 'mA' })],
    });

    const { rerender } = renderWithProviders(createElement(ChatWindow), {
      locale: 'en',
    });

    await user.click(
      screen.getByRole('button', { name: enMessages.chatAttachMention }),
    );
    expect(await screen.findByText('Order #4444')).toBeInTheDocument();

    // Switch session while the picker is open with session A's order rendered
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      currentSession: sessionB,
      sendMessage,
      messages: [makeMessage({ sessionId: 'session-B', messageId: 'mB' })],
    });
    rerender(createElement(ChatWindow));

    // Synchronously right after session switch (no waiting for dialog exit transition):
    // no order from session A remains in the document and nothing is attached.
    expect(screen.queryByText('Order #4444')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: enMessages.chatRemoveOrder }),
    ).not.toBeInTheDocument();

    vi.unstubAllGlobals();
  });

  it('drops an armed jump search on disconnect and does not call loadOlder after reconnect', () => {
    const loadOlder = vi.fn();
    const replyMsg = makeMessage({
      messageId: 'm-reply',
      content: 'See older',
      date: '2026-12-22T10:00:00.000Z',
      replyToId: 'm-missing',
      replyTo: {
        messageId: 'm-missing',
        senderId: 'user-1',
        senderRole: 'FREE',
        content: 'Older unloaded message',
      },
    });

    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      isConnected: true,
      hasOlder: true,
      isLoadingOlder: false,
      messages: [replyMsg],
      loadOlder,
    });

    const { rerender } = renderWithProviders(createElement(ChatWindow), {
      locale: 'en',
    });

    fireEvent.click(
      screen.getByRole('button', { name: /You.*Older unloaded message/ }),
    );
    expect(loadOlder).toHaveBeenCalledTimes(1);

    // Fetch starts, then socket disconnects (ChatContext clears isLoadingOlder)
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      isConnected: true,
      hasOlder: true,
      isLoadingOlder: true,
      messages: [replyMsg],
      loadOlder,
    });
    rerender(createElement(ChatWindow));

    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      isConnected: false,
      hasOlder: true,
      isLoadingOlder: false,
      messages: [replyMsg],
      loadOlder,
    });
    rerender(createElement(ChatWindow));
    expect(loadOlder).toHaveBeenCalledTimes(1);

    // Reconnect and receive a new message: armed jump must stay cleared
    const incomingMsg = makeMessage({
      messageId: 'm-new',
      senderId: 'admin-1',
      senderRole: 'ADMIN',
      content: 'Back online',
      date: '2026-12-22T10:05:00.000Z',
    });
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      isConnected: true,
      hasOlder: true,
      isLoadingOlder: false,
      messages: [replyMsg, incomingMsg],
      loadOlder,
    });
    rerender(createElement(ChatWindow));

    expect(loadOlder).toHaveBeenCalledTimes(1);
  });

  it('does not call loadOlder when clicking an unloaded quote offline, while loaded quotes still jump offline', () => {
    const loadOlder = vi.fn();
    const loadedTarget = makeMessage({
      messageId: 'm-loaded',
      content: 'Already loaded message',
      date: '2026-12-22T09:00:00.000Z',
    });
    const replyToLoaded = makeMessage({
      messageId: 'm-reply-loaded',
      content: 'Reply to loaded',
      date: '2026-12-22T10:00:00.000Z',
      replyToId: 'm-loaded',
      replyTo: {
        messageId: 'm-loaded',
        senderId: 'user-1',
        senderRole: 'FREE',
        content: 'Already loaded message',
      },
    });
    const replyToUnloaded = makeMessage({
      messageId: 'm-reply-unloaded',
      content: 'Reply to unloaded',
      date: '2026-12-22T10:01:00.000Z',
      replyToId: 'm-unloaded',
      replyTo: {
        messageId: 'm-unloaded',
        senderId: 'user-1',
        senderRole: 'FREE',
        content: 'Unloaded message offline',
      },
    });

    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      isConnected: false,
      hasOlder: true,
      isLoadingOlder: false,
      messages: [loadedTarget, replyToLoaded, replyToUnloaded],
      loadOlder,
    });

    const { rerender } = renderWithProviders(createElement(ChatWindow), {
      locale: 'en',
    });

    // Clicking an unloaded quote while offline must not call loadOlder or arm a search
    fireEvent.click(
      screen.getByRole('button', { name: /You.*Unloaded message offline/ }),
    );
    expect(loadOlder).not.toHaveBeenCalled();

    // Jumping to an already-loaded message still works while offline
    fireEvent.click(
      screen.getByRole('button', { name: /You.*Already loaded message/ }),
    );
    const log = screen.getByRole('log', { name: enMessages.chatMessagesLabel });
    expect(log.querySelector('[data-message-id="m-loaded"]')).toHaveAttribute(
      'data-highlighted',
      'true',
    );

    // Reconnecting later must not trigger a delayed loadOlder from the earlier offline click
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      isConnected: true,
      hasOlder: true,
      isLoadingOlder: false,
      messages: [
        loadedTarget,
        replyToLoaded,
        replyToUnloaded,
        makeMessage({
          messageId: 'm-after',
          content: 'Later message',
          date: '2026-12-22T10:05:00.000Z',
        }),
      ],
      loadOlder,
    });
    rerender(createElement(ChatWindow));

    expect(loadOlder).not.toHaveBeenCalled();
  });

  it('links mentioned products to /product/SLUG for both customers and staff', () => {
    const product: ChatProductRef = {
      id: 'prod-1',
      slug: 'airpods-pro-2',
      name: JSON.stringify({ en: 'AirPods Pro 2' }),
      imgUrl: '/uploads/airpods.webp',
      price: 299,
      outOfStock: false,
    };

    const msgWithProduct = makeMessage({
      messageId: 'm-prod',
      content: 'Is this in stock?',
      productId: product.id,
      product,
    });

    mockUseUserContext.mockReturnValue({
      user: { id: 'user-1', grade: 'FREE', name: 'Customer' },
      accessToken: 'tok-cust',
    });
    mockUseChatContext.mockReturnValue({
      ...baseChatContext(),
      messages: [msgWithProduct],
    });

    const { rerender } = renderWithProviders(createElement(ChatWindow), {
      locale: 'en',
    });

    expect(screen.getByRole('link', { name: /AirPods Pro 2/ })).toHaveAttribute(
      'href',
      '/product/airpods-pro-2',
    );

    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN', name: 'Admin' },
      accessToken: 'tok-admin',
    });
    rerender(createElement(ChatWindow));

    expect(screen.getByRole('link', { name: /AirPods Pro 2/ })).toHaveAttribute(
      'href',
      '/product/airpods-pro-2',
    );
  });

  describe('product mention drafts', () => {
    const mentionOrder: ChatOrderRef = {
      id: 'ord-22',
      orderNumber: '2200',
      status: 'PENDING',
      totalPrice: '150',
      createdAt: '2026-12-21T10:00:00.000Z',
      productNames: [JSON.stringify({ en: 'Case' })],
    };
    const mentionProduct: ChatProductRef = {
      id: 'prod-22',
      slug: 'macbook-air-m3',
      name: JSON.stringify({ en: 'MacBook Air M3' }),
      imgUrl: '/uploads/mba.webp',
      price: 1299,
      outOfStock: false,
    };

    const setupMentionWindow = () => {
      const user = userEvent.setup();
      const sendMessage = vi.fn();
      const fetchMock = vi.fn((url: string) => {
        if (url.includes('/api/chat/products')) {
          return Promise.resolve({
            ok: true,
            json: async () => ({ success: true, data: [mentionProduct] }),
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () => ({ success: true, data: [mentionOrder] }),
        });
      });
      vi.stubGlobal('fetch', fetchMock);

      const sessionA: ChatSession = {
        ...makeSession('ACTIVE'),
        id: 'session-A',
      };
      mockUseUserContext.mockReturnValue({
        user: { id: 'user-1', grade: 'FREE', name: 'Customer' },
        accessToken: 'tok-cust',
      });
      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        currentSession: sessionA,
        sendMessage,
        messages: [makeMessage({ sessionId: 'session-A', messageId: 'mA' })],
      });

      const rendered = renderWithProviders(createElement(ChatWindow), {
        locale: 'en',
      });

      const pickOrder = async () => {
        await user.click(
          screen.getByRole('button', { name: enMessages.chatAttachMention }),
        );
        await user.click(
          await screen.findByRole('button', { name: /Order #2200/ }),
        );
        await waitFor(() => {
          expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });
      };

      const pickProduct = async () => {
        await user.click(
          screen.getByRole('button', { name: enMessages.chatAttachMention }),
        );
        await user.click(
          screen.getByRole('tab', { name: enMessages.products }),
        );
        await user.click(
          await screen.findByRole('button', { name: /MacBook Air M3/ }),
        );
        await waitFor(() => {
          expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });
      };

      return {
        user,
        sendMessage,
        rerender: rendered.rerender,
        pickOrder,
        pickProduct,
      };
    };

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('replaces orderDraft when a product is picked', async () => {
      const { pickOrder, pickProduct } = setupMentionWindow();

      await pickOrder();
      expect(
        screen.getByRole('button', { name: enMessages.chatRemoveOrder }),
      ).toBeInTheDocument();

      await pickProduct();
      expect(
        screen.queryByRole('button', { name: enMessages.chatRemoveOrder }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: enMessages.chatRemoveProduct }),
      ).toBeInTheDocument();
    });

    it('replaces productDraft when an order is picked', async () => {
      const { pickOrder, pickProduct } = setupMentionWindow();

      await pickProduct();
      expect(
        screen.getByRole('button', { name: enMessages.chatRemoveProduct }),
      ).toBeInTheDocument();

      await pickOrder();
      expect(
        screen.queryByRole('button', { name: enMessages.chatRemoveProduct }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: enMessages.chatRemoveOrder }),
      ).toBeInTheDocument();
    });

    it('sends only the product ref and clears productDraft after sending', async () => {
      const { user, sendMessage, pickProduct } = setupMentionWindow();

      await pickProduct();
      const field = screen.getByRole('textbox');
      await user.type(field, 'Do you have this laptop?');
      await user.keyboard('{Enter}');

      expect(sendMessage).toHaveBeenCalledWith('Do you have this laptop?', {
        product: mentionProduct,
      });
      expect(
        screen.queryByRole('button', { name: enMessages.chatRemoveProduct }),
      ).not.toBeInTheDocument();
    });

    it('clears productDraft immediately when switching sessions', async () => {
      const { sendMessage, rerender, pickProduct } = setupMentionWindow();

      await pickProduct();
      expect(
        screen.getByRole('button', { name: enMessages.chatRemoveProduct }),
      ).toBeInTheDocument();

      const sessionB: ChatSession = {
        ...makeSession('ACTIVE'),
        id: 'session-B',
      };
      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        currentSession: sessionB,
        sendMessage,
        messages: [makeMessage({ sessionId: 'session-B', messageId: 'mB' })],
      });
      rerender(createElement(ChatWindow));

      expect(
        screen.queryByRole('button', { name: enMessages.chatRemoveProduct }),
      ).not.toBeInTheDocument();
    });
  });

  describe('imperative attachOrder ref handle', () => {
    const refOrder: ChatOrderRef = {
      id: 'ord-ref-1',
      orderNumber: '9001',
      status: 'IN_PROGRESS',
      totalPrice: '250',
      createdAt: '2026-12-22T10:00:00.000Z',
      productNames: [JSON.stringify({ en: 'Tablet' })],
    };

    it('attaches an order draft via ref, focuses the textbox, and sends the order ref', async () => {
      const user = userEvent.setup();
      const sendMessage = vi.fn();
      mockUseUserContext.mockReturnValue({
        user: { id: 'admin-1', grade: 'ADMIN', name: 'Admin' },
        accessToken: 'tok-admin',
      });
      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        sendMessage,
      });

      const ref = createRef<ChatWindowHandle>();
      renderWithProviders(createElement(ChatWindow, { ref }), { locale: 'en' });

      act(() => {
        ref.current?.attachOrder(refOrder);
      });

      expect(screen.getByText('Order #9001')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: enMessages.chatRemoveOrder }),
      ).toBeInTheDocument();

      const field = screen.getByRole('textbox');
      expect(field).toHaveFocus();

      await user.type(field, 'Checking your order');
      await user.keyboard('{Enter}');

      expect(sendMessage).toHaveBeenCalledWith('Checking your order', {
        order: refOrder,
      });
      expect(
        screen.queryByRole('button', { name: enMessages.chatRemoveOrder }),
      ).not.toBeInTheDocument();
    });

    const refProduct: ChatProductRef = {
      id: 'prod-ref-1',
      slug: 'galaxy-tab-s10',
      name: JSON.stringify({ en: 'Galaxy Tab S10' }),
      imgUrl: '/uploads/tab.webp',
      price: 699,
      outOfStock: false,
    };

    it('attaches a product draft via ref, replaces an order draft, and sends the product ref', async () => {
      const user = userEvent.setup();
      const sendMessage = vi.fn();
      mockUseUserContext.mockReturnValue({
        user: { id: 'admin-1', grade: 'ADMIN', name: 'Admin' },
        accessToken: 'tok-admin',
      });
      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        sendMessage,
      });

      const ref = createRef<ChatWindowHandle>();
      renderWithProviders(createElement(ChatWindow, { ref }), { locale: 'en' });

      act(() => {
        ref.current?.attachOrder(refOrder);
      });
      expect(
        screen.getByRole('button', { name: enMessages.chatRemoveOrder }),
      ).toBeInTheDocument();

      act(() => {
        ref.current?.attachProduct(refProduct);
      });

      expect(
        screen.queryByRole('button', { name: enMessages.chatRemoveOrder }),
      ).not.toBeInTheDocument();
      expect(screen.getByText('Galaxy Tab S10')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: enMessages.chatRemoveProduct }),
      ).toBeInTheDocument();

      const field = screen.getByRole('textbox');
      expect(field).toHaveFocus();

      await user.type(field, 'Checking stock on this');
      await user.keyboard('{Enter}');

      expect(sendMessage).toHaveBeenCalledWith('Checking stock on this', {
        product: refProduct,
      });
      expect(
        screen.queryByRole('button', { name: enMessages.chatRemoveProduct }),
      ).not.toBeInTheDocument();
    });

    it('ignores attachOrder and attachProduct when the session is closed', () => {
      mockUseUserContext.mockReturnValue({
        user: { id: 'admin-1', grade: 'ADMIN', name: 'Admin' },
        accessToken: 'tok-admin',
      });
      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        currentSession: makeSession('CLOSED'),
      });

      const ref = createRef<ChatWindowHandle>();
      renderWithProviders(createElement(ChatWindow, { ref }), { locale: 'en' });

      act(() => {
        ref.current?.attachOrder(refOrder);
        ref.current?.attachProduct(refProduct);
      });

      expect(screen.queryByText('Order #9001')).not.toBeInTheDocument();
      expect(screen.queryByText('Galaxy Tab S10')).not.toBeInTheDocument();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });
  });

  describe('history loading states', () => {
    it('shows a spinner instead of the welcome banner while loading and still lists unsent messages', () => {
      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        messages: [
          makeMessage({
            messageId: undefined,
            tempId: 'tmp-1',
            content: 'Pending message',
            status: 'sending',
          }),
        ],
        historyStatus: 'loading',
      });

      renderWithProviders(createElement(ChatWindow), { locale: 'en' });

      expect(screen.getByRole('progressbar')).toBeInTheDocument();
      expect(
        screen.queryByText(enMessages.chatWelcomeMessage),
      ).not.toBeInTheDocument();
      expect(screen.getByText('Pending message')).toBeInTheDocument();
    });

    it('shows a spinner instead of the welcome banner when idle on an open session', () => {
      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        messages: [],
        currentSession: makeSession('ACTIVE'),
        historyStatus: 'idle',
      });

      renderWithProviders(createElement(ChatWindow), { locale: 'en' });

      expect(screen.getByRole('progressbar')).toBeInTheDocument();
      expect(
        screen.queryByText(enMessages.chatWelcomeMessage),
      ).not.toBeInTheDocument();
    });

    it('does not show a spinner when idle on a closed session', () => {
      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        messages: [],
        currentSession: makeSession('CLOSED'),
        historyStatus: 'idle',
      });

      renderWithProviders(createElement(ChatWindow), { locale: 'en' });

      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      expect(
        screen.getByText(enMessages.chatWelcomeMessage),
      ).toBeInTheDocument();
    });

    it('shows an error alert when history fails and retries with the session id', async () => {
      const user = userEvent.setup();
      const loadMessages = vi.fn();
      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        messages: [],
        currentSession: { ...makeSession('ACTIVE'), id: 'session-retry-42' },
        historyStatus: 'failed',
        loadMessages,
      });

      renderWithProviders(createElement(ChatWindow), { locale: 'en' });

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(enMessages.chatHistoryLoadError);
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      expect(
        screen.queryByText(enMessages.chatWelcomeMessage),
      ).not.toBeInTheDocument();

      await user.click(
        screen.getByRole('button', { name: enMessages.tryAgain }),
      );
      expect(loadMessages).toHaveBeenCalledWith('session-retry-42');
    });

    it('shows the welcome banner or start text when ready and empty', () => {
      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        messages: [],
        historyStatus: 'ready',
      });

      const { rerender } = renderWithProviders(createElement(ChatWindow), {
        locale: 'en',
      });

      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(
        screen.getByText(enMessages.chatWelcomeMessage),
      ).toBeInTheDocument();

      mockUseUserContext.mockReturnValue({
        user: { id: 'admin-1', grade: 'ADMIN', name: 'Admin' },
      });
      rerender(createElement(ChatWindow));

      expect(
        screen.getByText(enMessages.chatStartConversation),
      ).toBeInTheDocument();
    });

    it('shows neither spinner nor alert when server messages are already present', () => {
      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        messages: [makeMessage({ messageId: 'm1', content: 'Loaded msg' })],
        historyStatus: 'loading',
      });

      const { rerender } = renderWithProviders(createElement(ChatWindow), {
        locale: 'en',
      });

      expect(screen.getByText('Loaded msg')).toBeInTheDocument();
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();

      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        messages: [makeMessage({ messageId: 'm1', content: 'Loaded msg' })],
        historyStatus: 'failed',
      });
      rerender(createElement(ChatWindow));

      expect(screen.getByText('Loaded msg')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  describe('draft persistence', () => {
    it('restores a saved draft on mount, updates it while typing, and removes it after sending', async () => {
      const user = userEvent.setup();
      const sendMessage = vi.fn();
      setChatDraft('user-1', 'session-1', 'Half typed');

      mockUseChatContext.mockReturnValue({
        ...baseChatContext(),
        sendMessage,
      });

      renderWithProviders(createElement(ChatWindow), { locale: 'en' });

      const field = screen.getByRole('textbox');
      expect(field).toHaveValue('Half typed');

      await user.type(field, ' question');
      expect(getChatDraft('user-1', 'session-1')).toBe('Half typed question');

      await user.keyboard('{Enter}');
      expect(sendMessage).toHaveBeenCalledWith('Half typed question');
      expect(getChatDraft('user-1', 'session-1')).toBe('');
    });

    it('keeps drafts separate per session when switching back and forth', async () => {
      const user = userEvent.setup();
      const open = (id: string) =>
        mockUseChatContext.mockReturnValue({
          ...baseChatContext(),
          currentSession: { ...makeSession('ACTIVE'), id },
        });

      open('session-A');
      const { rerender } = renderWithProviders(createElement(ChatWindow), {
        locale: 'en',
      });

      await user.type(screen.getByRole('textbox'), 'Draft for A');

      open('session-B');
      rerender(createElement(ChatWindow));
      expect(screen.getByRole('textbox')).toHaveValue('');

      await user.type(screen.getByRole('textbox'), 'Draft for B');

      open('session-A');
      rerender(createElement(ChatWindow));
      expect(screen.getByRole('textbox')).toHaveValue('Draft for A');

      open('session-B');
      rerender(createElement(ChatWindow));
      expect(screen.getByRole('textbox')).toHaveValue('Draft for B');
    });
  });
});
