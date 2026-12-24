// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import { STAFF_GROUP_SESSION_ID } from '@/lib/staffGroupChat';
import AdminChatPanel from '@/pages/components/admin/AdminChatPanel';
import { getViewedChatSession } from '@/pages/lib/chatViewing';
import { useChatContext } from '@/pages/lib/ChatContext';
import {
  setPendingChatOrder,
  takePendingChatOrder,
} from '@/pages/lib/pendingChatOrder';
import type {
  ChatGroupInfo,
  ChatOrderRef,
  ChatProductRef,
  ChatSession,
} from '@/pages/lib/types';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const routerState = vi.hoisted(() => ({
  isReady: true,
  query: {} as Record<string, string>,
  replace: vi.fn(),
  push: vi.fn(),
  back: vi.fn(),
}));
const wsState = vi.hoisted(() => ({
  isConnected: true,
  send: vi.fn(),
}));
const mediaState = vi.hoisted(() => ({
  isMdUp: true,
  isXlUp: false,
}));
const mockMarkSessionAsRead = vi.hoisted(() =>
  vi.fn().mockResolvedValue(undefined),
);
const mockAttachOrder = vi.hoisted(() => vi.fn());
const mockAttachProduct = vi.hoisted(() => vi.fn());
const userState = vi.hoisted(() => ({
  user: { id: 'admin-1', grade: 'ADMIN' },
  accessToken: 'tok-admin',
}));

vi.mock('next/router', () => ({
  useRouter: () => ({
    isReady: routerState.isReady,
    query: routerState.query,
    locale: 'en',
    replace: routerState.replace,
    push: routerState.push,
    back: routerState.back,
  }),
}));
vi.mock('@/pages/lib/WebSocketContext', () => ({
  useWebSocketContext: () => ({
    isConnected: wsState.isConnected,
    send: wsState.send,
    subscribe: () => () => {},
  }),
}));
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
    showPresence: false,
    online: false,
    statusLabel: '',
    title: 'Customer',
  }),
}));
vi.mock('@/pages/lib/hooks/useSessionClosedNotice', () => ({
  useSessionClosedNotice: () => ({ open: false, close: vi.fn() }),
}));
vi.mock('@/pages/components/chat/CustomerNotes', () => ({
  default: (): null => null,
}));
vi.mock('@/pages/components/chat/ChatSessionList', () => ({
  default: ({
    onSelectSession,
  }: {
    onSelectSession: (session: ChatSession) => void;
  }) =>
    createElement(
      'div',
      null,
      'LIST',
      createElement(
        'button',
        {
          type: 'button',
          onClick: () =>
            onSelectSession({
              id: 's1',
              status: 'ACTIVE',
              createdAt: '2026-12-22T10:00:00.000Z',
              updatedAt: '2026-12-22T10:00:00.000Z',
            }),
        },
        'pick-s1',
      ),
    ),
}));
vi.mock('@/pages/components/chat/ChatWindow', async () => {
  const react = await vi.importActual<typeof import('react')>('react');
  const MockChatWindow = react.forwardRef((_props, ref) => {
    react.useImperativeHandle(ref, () => ({
      attachOrder: mockAttachOrder,
      attachProduct: mockAttachProduct,
    }));
    return react.createElement('div', null, 'WINDOW');
  });
  MockChatWindow.displayName = 'MockChatWindow';
  return { default: MockChatWindow };
});
vi.mock('@mui/material', async (orig) => ({
  ...(await orig<typeof import('@mui/material')>()),
  useMediaQuery: (query: unknown) => {
    const queryStr = typeof query === 'string' ? query : '';
    if (queryStr.includes('1536')) return mediaState.isXlUp;
    return mediaState.isMdUp;
  },
}));

const joinSession = vi.fn().mockResolvedValue(true);
const ctx = (over: Record<string, unknown> = {}) =>
  vi.mocked(useChatContext).mockReturnValue({
    isConnected: true,
    onlineUserIds: new Set<string>(),
    currentSession: undefined,
    setCurrentSession: vi.fn(),
    endSession: vi.fn(),
    markSessionAnswered: vi.fn().mockResolvedValue(undefined),
    loadSessions: vi.fn(),
    loadMessages: vi.fn(),
    joinSession,
    sessions: [{ id: 's1' }],
    messages: [],
    ...over,
  } as never);

describe('AdminChatPanel', () => {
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

  const fetchMock = vi.fn();

  beforeEach(() => {
    joinSession.mockClear();
    mockMarkSessionAsRead.mockClear();
    mockAttachOrder.mockClear();
    mockAttachProduct.mockClear();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: [] as ChatOrderRef[] }),
    });
    vi.stubGlobal('fetch', fetchMock);
    routerState.isReady = true;
    routerState.query = {};
    routerState.replace.mockClear();
    routerState.push.mockClear();
    routerState.back.mockClear();
    wsState.isConnected = true;
    wsState.send.mockClear();
    mediaState.isMdUp = true;
    mediaState.isXlUp = false;
    userState.user = { id: 'admin-1', grade: 'ADMIN' };
    setVisibility('visible');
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

  it('shows the list and a prompt when nothing is open', () => {
    ctx();
    renderWithProviders(createElement(AdminChatPanel));
    expect(screen.getByText('LIST')).toBeTruthy();
    expect(screen.getByText('Select a chat on the left')).toBeTruthy();
  });

  it('joins the conversation named by ?session=', async () => {
    routerState.query = { session: 's1' };
    ctx();
    renderWithProviders(createElement(AdminChatPanel));
    await waitFor(() => expect(joinSession).toHaveBeenCalledWith('s1'));
  });

  it('shows the conversation with an End button for an open session', () => {
    ctx({ currentSession: { id: 's1', status: 'ACTIVE' } });
    renderWithProviders(createElement(AdminChatPanel));
    expect(screen.getByText('WINDOW')).toBeTruthy();
    expect(screen.getByText('Customer')).toBeTruthy();
    expect(screen.getByText(/end/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('shows a Back button on phone and clicking it clears currentSession', async () => {
    mediaState.isMdUp = false;
    const setCurrentSession = vi.fn();
    const user = userEvent.setup();
    ctx({
      currentSession: { id: 's1', status: 'ACTIVE' },
      setCurrentSession,
    });
    renderWithProviders(createElement(AdminChatPanel));

    const backButton = screen.getByRole('button', { name: 'Back' });
    expect(backButton).toBeTruthy();
    await user.click(backButton);
    expect(setCurrentSession).toHaveBeenCalledWith(undefined);
  });

  it('hides the End button for the staff group chat', () => {
    ctx({
      currentSession: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
    });
    renderWithProviders(createElement(AdminChatPanel));
    expect(screen.getByText('WINDOW')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /end/i })).toBeNull();
  });

  it('debounces markSessionAsRead for incoming staff group messages while visible and ignores own messages', () => {
    vi.useFakeTimers();
    ctx({
      currentSession: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
      messages: [],
    });
    const { rerender } = renderWithProviders(createElement(AdminChatPanel));
    // Called once on session open
    expect(mockMarkSessionAsRead).toHaveBeenCalledTimes(1);
    mockMarkSessionAsRead.mockClear();

    // Own message should not trigger markSessionAsRead
    ctx({
      currentSession: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
      messages: [
        {
          type: 'message',
          sessionId: STAFF_GROUP_SESSION_ID,
          messageId: 'm-mine',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'My update',
        },
      ],
    });
    rerender(createElement(AdminChatPanel));
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(mockMarkSessionAsRead).not.toHaveBeenCalled();

    // Two incoming messages within 1000ms debounce into a single call
    ctx({
      currentSession: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
      messages: [
        {
          type: 'message',
          sessionId: STAFF_GROUP_SESSION_ID,
          messageId: 'm-1',
          senderId: 'admin-2',
          senderRole: 'ADMIN',
          content: 'First',
        },
      ],
    });
    rerender(createElement(AdminChatPanel));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(mockMarkSessionAsRead).not.toHaveBeenCalled();

    ctx({
      currentSession: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
      messages: [
        {
          type: 'message',
          sessionId: STAFF_GROUP_SESSION_ID,
          messageId: 'm-1',
          senderId: 'admin-2',
          senderRole: 'ADMIN',
          content: 'First',
        },
        {
          type: 'message',
          sessionId: STAFF_GROUP_SESSION_ID,
          messageId: 'm-2',
          senderId: 'admin-2',
          senderRole: 'ADMIN',
          content: 'Second',
        },
      ],
    });
    rerender(createElement(AdminChatPanel));
    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(mockMarkSessionAsRead).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(mockMarkSessionAsRead).toHaveBeenCalledTimes(1);
    expect(mockMarkSessionAsRead).toHaveBeenCalledWith(STAFF_GROUP_SESSION_ID);
  });

  it('does not mark staff group read while hidden, and marks read when tab becomes visible again', () => {
    vi.useFakeTimers();
    setVisibility('hidden');
    ctx({
      currentSession: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
      messages: [],
    });
    const { rerender, unmount } = renderWithProviders(
      createElement(AdminChatPanel),
    );
    mockMarkSessionAsRead.mockClear();

    ctx({
      currentSession: { id: STAFF_GROUP_SESSION_ID, status: 'ACTIVE' },
      messages: [
        {
          type: 'message',
          sessionId: STAFF_GROUP_SESSION_ID,
          messageId: 'm-hidden',
          senderId: 'admin-2',
          senderRole: 'ADMIN',
          content: 'While hidden',
        },
      ],
    });
    rerender(createElement(AdminChatPanel));
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(mockMarkSessionAsRead).not.toHaveBeenCalled();

    setVisibility('visible');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(mockMarkSessionAsRead).toHaveBeenCalledTimes(1);
    expect(mockMarkSessionAsRead).toHaveBeenCalledWith(STAFF_GROUP_SESSION_ID);

    // Listener cleaned up after unmount
    mockMarkSessionAsRead.mockClear();
    unmount();
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(mockMarkSessionAsRead).not.toHaveBeenCalled();
  });

  describe('customer details panel responsive layout', () => {
    const sampleOrder: ChatOrderRef = {
      id: 'ord-panel-1',
      orderNumber: '4242',
      status: 'PENDING',
      totalPrice: '199',
      createdAt: '2026-12-22T10:00:00.000Z',
      productNames: [JSON.stringify({ en: 'Headphones' })],
    };

    const makeCustomerSession = (id = 's1'): ChatSession => ({
      id,
      status: 'ACTIVE',
      createdAt: '2026-12-22T10:00:00.000Z',
      updatedAt: '2026-12-22T10:00:00.000Z',
      users: [
        {
          id: `cust-${id}`,
          name: `Customer ${id}`,
          email: `${id}@example.com`,
          grade: 'FREE',
          phoneNumber: '+99361112233',
        } as NonNullable<ChatSession['users']>[number],
      ],
    });

    it('shows the customer panel inline at xl without a header toggle button and forwards attachOrder', async () => {
      const user = userEvent.setup();
      mediaState.isMdUp = true;
      mediaState.isXlUp = true;
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: [sampleOrder] }),
      });

      ctx({ currentSession: makeCustomerSession('s1') });
      renderWithProviders(createElement(AdminChatPanel), { locale: 'en' });

      expect(
        screen.queryByRole('button', { name: enMessages.customerDetails }),
      ).toBeNull();
      expect(screen.getByText('Customer s1')).toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const attachBtn = await screen.findByRole('button', {
        name: `${enMessages.chatAttachOrder} #4242`,
      });
      await user.click(attachBtn);
      expect(mockAttachOrder).toHaveBeenCalledWith(sampleOrder);
    });

    it('between md and xl shows a header button left of End, fetches only when opened, and closes drawer on attach, session change, or xl resize', async () => {
      const user = userEvent.setup();
      mediaState.isMdUp = true;
      mediaState.isXlUp = false;
      fetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({ success: true, data: [sampleOrder] }),
      });

      ctx({ currentSession: makeCustomerSession('s1') });
      const { container, rerender } = renderWithProviders(
        createElement(AdminChatPanel),
        { locale: 'en' },
      );

      // Drawer is closed initially: no inline panel and no fetch yet
      expect(screen.queryByText('Customer s1')).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();

      const detailsBtn = screen.getByRole('button', {
        name: enMessages.customerDetails,
      });
      const endBtn = screen.getByRole('button', {
        name: enMessages.chatEndButton,
      });
      const buttons: HTMLElement[] = Array.from(
        container.querySelectorAll('button'),
      );
      expect(buttons.indexOf(detailsBtn)).toBeLessThan(buttons.indexOf(endBtn));

      // Open drawer -> mounts panel and fetches orders
      await user.click(detailsBtn);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Customer s1')).toBeInTheDocument();

      // Attaching from drawer forwards the order and closes the drawer
      const attachBtn = await screen.findByRole('button', {
        name: `${enMessages.chatAttachOrder} #4242`,
      });
      await user.click(attachBtn);
      expect(mockAttachOrder).toHaveBeenCalledWith(sampleOrder);
      await waitFor(() => {
        expect(screen.queryByText('Customer s1')).toBeNull();
      });

      // Reopen drawer, then switch session -> drawer closes
      await user.click(detailsBtn);
      expect(await screen.findByText('Customer s1')).toBeInTheDocument();
      ctx({ currentSession: makeCustomerSession('s2') });
      rerender(createElement(AdminChatPanel));
      await waitFor(() => {
        expect(screen.queryByText('Customer s2')).toBeNull();
      });

      // Reopen drawer, then resize to xl -> drawer closes and inline panel renders
      await user.click(
        screen.getByRole('button', { name: enMessages.customerDetails }),
      );
      expect(await screen.findByText('Customer s2')).toBeInTheDocument();
      mediaState.isXlUp = true;
      rerender(createElement(AdminChatPanel));
      expect(
        screen.queryByRole('button', { name: enMessages.customerDetails }),
      ).toBeNull();
      expect(screen.getByText('Customer s2')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: enMessages.close }),
      ).toBeNull();
    });

    it('renders neither panel nor button on phones below md', () => {
      mediaState.isMdUp = false;
      mediaState.isXlUp = false;
      ctx({ currentSession: makeCustomerSession('s1') });
      renderWithProviders(createElement(AdminChatPanel), { locale: 'en' });

      expect(screen.queryByText('Customer s1')).toBeNull();
      expect(
        screen.queryByRole('button', { name: enMessages.customerDetails }),
      ).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    const sampleProduct: ChatProductRef = {
      id: 'prod-panel-1',
      slug: 'pixel-9',
      name: JSON.stringify({ en: 'Pixel 9' }),
      imgUrl: '/uploads/pixel-9.webp',
      price: 799,
      outOfStock: false,
    };

    const sampleGroupInfo: ChatGroupInfo = {
      members: [
        { id: 'admin-1', name: 'Aman' },
        { id: 'admin-2', name: 'Begench' },
      ],
      orders: [sampleOrder],
      products: [sampleProduct],
    };

    const groupSession: ChatSession = {
      id: STAFF_GROUP_SESSION_ID,
      status: 'ACTIVE',
      createdAt: '2026-12-22T10:00:00.000Z',
      updatedAt: '2026-12-22T10:00:00.000Z',
    };

    it('shows the staff group panel inline at xl without a header button and forwards attachOrder and attachProduct', async () => {
      const user = userEvent.setup();
      mediaState.isMdUp = true;
      mediaState.isXlUp = true;
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: sampleGroupInfo }),
      });

      ctx({
        currentSession: groupSession,
        onlineUserIds: new Set<string>(['admin-1']),
      });
      renderWithProviders(createElement(AdminChatPanel), { locale: 'en' });

      expect(
        screen.queryByRole('button', { name: enMessages.chatGroupMembers }),
      ).toBeNull();
      expect(
        screen.queryByRole('button', { name: enMessages.customerDetails }),
      ).toBeNull();
      expect(
        screen.queryByRole('button', { name: enMessages.chatEndButton }),
      ).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/chat/group',
        expect.objectContaining({ method: 'GET' }),
      );

      expect(
        await screen.findByText(`Aman (${enMessages.chatYou})`),
      ).toBeInTheDocument();

      await user.click(
        screen.getByRole('button', {
          name: `${enMessages.chatAttachOrder} #4242`,
        }),
      );
      expect(mockAttachOrder).toHaveBeenCalledWith(sampleOrder);

      await user.click(
        screen.getByRole('button', {
          name: `${enMessages.chatAttachOrder} Pixel 9`,
        }),
      );
      expect(mockAttachProduct).toHaveBeenCalledWith(sampleProduct);
    });

    it('shows the staff group header button and drawer between md and xl and closes drawer on attach', async () => {
      const user = userEvent.setup();
      mediaState.isMdUp = true;
      mediaState.isXlUp = false;
      fetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({ success: true, data: sampleGroupInfo }),
      });

      ctx({
        currentSession: groupSession,
        onlineUserIds: new Set<string>(['admin-1']),
      });
      renderWithProviders(createElement(AdminChatPanel), { locale: 'en' });

      expect(fetchMock).not.toHaveBeenCalled();
      expect(
        screen.queryByRole('button', { name: enMessages.chatEndButton }),
      ).toBeNull();

      const membersBtn = screen.getByRole('button', {
        name: enMessages.chatGroupMembers,
      });
      await user.click(membersBtn);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(
        await screen.findByText(`Aman (${enMessages.chatYou})`),
      ).toBeInTheDocument();

      await user.click(
        screen.getByRole('button', {
          name: `${enMessages.chatAttachOrder} Pixel 9`,
        }),
      );
      expect(mockAttachProduct).toHaveBeenCalledWith(sampleProduct);
      await waitFor(() => {
        expect(screen.queryByText(`Aman (${enMessages.chatYou})`)).toBeNull();
      });

      await user.click(membersBtn);
      await user.click(
        await screen.findByRole('button', {
          name: `${enMessages.chatAttachOrder} #4242`,
        }),
      );
      expect(mockAttachOrder).toHaveBeenCalledWith(sampleOrder);
      await waitFor(() => {
        expect(screen.queryByText(`Aman (${enMessages.chatYou})`)).toBeNull();
      });
    });

    it('renders neither panel nor button for the staff group chat on phones below md', () => {
      mediaState.isMdUp = false;
      mediaState.isXlUp = false;
      ctx({ currentSession: groupSession });
      renderWithProviders(createElement(AdminChatPanel), { locale: 'en' });

      expect(
        screen.queryByRole('button', { name: enMessages.chatGroupMembers }),
      ).toBeNull();
      expect(
        screen.queryByRole('button', { name: enMessages.customerDetails }),
      ).toBeNull();
      expect(
        screen.queryByRole('heading', { name: enMessages.chatGroupMembers }),
      ).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('loads history when open session only has restored unsent messages without messageId', () => {
    const loadMessages = vi.fn();
    ctx({
      isConnected: true,
      currentSession: { id: 's1', status: 'ACTIVE' },
      loadMessages,
      messages: [
        {
          type: 'message',
          sessionId: 's1',
          tempId: 'tmp-1',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'unsent draft',
          status: 'sending',
        },
      ],
    });

    renderWithProviders(createElement(AdminChatPanel));

    expect(loadMessages).toHaveBeenCalledWith('s1');
  });

  describe('mark as answered header action', () => {
    const unansweredSession: ChatSession = {
      id: 's1',
      status: 'ACTIVE',
      createdAt: '2026-12-22T08:00:00.000Z',
      updatedAt: '2026-12-22T09:00:00.000Z',
      messages: [
        {
          id: 'm1',
          senderId: 'cust-1',
          senderRole: 'FREE',
          content: 'Thanks!',
          createdAt: '2026-12-22T09:00:00.000Z',
        },
      ],
    };

    it('shows the button before End on md+, calls markSessionAnswered, and ignores clicks while in flight', async () => {
      const user = userEvent.setup();
      let resolveMark!: () => void;
      const markSessionAnswered = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveMark = resolve;
          }),
      );

      ctx({
        currentSession: unansweredSession,
        sessions: [unansweredSession],
        markSessionAnswered,
      });

      const { container } = renderWithProviders(createElement(AdminChatPanel), {
        locale: 'en',
      });

      const markBtn = screen.getByRole('button', {
        name: enMessages.chatMarkAnswered,
      });
      const endBtn = screen.getByRole('button', {
        name: enMessages.chatEndButton,
      });
      const buttons: Element[] = Array.from(
        container.querySelectorAll('button'),
      );
      expect(buttons.indexOf(markBtn)).toBeLessThan(buttons.indexOf(endBtn));

      await user.click(markBtn);
      await user.click(markBtn);
      expect(markSessionAnswered).toHaveBeenCalledTimes(1);
      expect(markSessionAnswered).toHaveBeenCalledWith('s1');

      await act(async () => {
        resolveMark();
      });
    });

    it('shows an icon button with aria-label on phones and calls markSessionAnswered', async () => {
      const user = userEvent.setup();
      mediaState.isMdUp = false;
      const markSessionAnswered = vi.fn().mockResolvedValue(undefined);

      ctx({
        currentSession: unansweredSession,
        sessions: [unansweredSession],
        markSessionAnswered,
      });

      renderWithProviders(createElement(AdminChatPanel), { locale: 'en' });

      const markBtn = screen.getByRole('button', {
        name: enMessages.chatMarkAnswered,
      });
      await user.click(markBtn);
      expect(markSessionAnswered).toHaveBeenCalledWith('s1');
    });

    it('hides the button when answered, staff group, or closed', () => {
      const answered: ChatSession = {
        ...unansweredSession,
        messages: [
          {
            ...unansweredSession.messages![0],
            isRead: true,
          },
        ],
      };
      ctx({ currentSession: answered, sessions: [answered] });
      const { rerender } = renderWithProviders(createElement(AdminChatPanel), {
        locale: 'en',
      });
      expect(
        screen.queryByRole('button', { name: enMessages.chatMarkAnswered }),
      ).toBeNull();

      const staffGroup: ChatSession = {
        ...unansweredSession,
        id: STAFF_GROUP_SESSION_ID,
      };
      ctx({ currentSession: staffGroup, sessions: [staffGroup] });
      rerender(createElement(AdminChatPanel));
      expect(
        screen.queryByRole('button', { name: enMessages.chatMarkAnswered }),
      ).toBeNull();

      const closed: ChatSession = {
        ...unansweredSession,
        status: 'CLOSED',
      };
      ctx({ currentSession: closed, sessions: [closed] });
      rerender(createElement(AdminChatPanel));
      expect(
        screen.queryByRole('button', { name: enMessages.chatMarkAnswered }),
      ).toBeNull();
    });
  });

  it('debounces markSessionAsRead for incoming messages in regular customer sessions too', () => {
    vi.useFakeTimers();
    ctx({
      currentSession: { id: 's1', status: 'ACTIVE' },
      messages: [],
    });
    const { rerender } = renderWithProviders(createElement(AdminChatPanel));
    expect(mockMarkSessionAsRead).toHaveBeenCalledTimes(1);
    mockMarkSessionAsRead.mockClear();

    ctx({
      currentSession: { id: 's1', status: 'ACTIVE' },
      messages: [
        {
          type: 'message',
          sessionId: 's1',
          messageId: 'm-cust-1',
          senderId: 'cust-1',
          senderRole: 'FREE',
          content: 'Hello',
        },
      ],
    });
    rerender(createElement(AdminChatPanel));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(mockMarkSessionAsRead).toHaveBeenCalledTimes(1);
    expect(mockMarkSessionAsRead).toHaveBeenCalledWith('s1');
  });

  it('reports viewing_session for the open session and clears it on unmount', () => {
    ctx({ currentSession: { id: 's1', status: 'ACTIVE' } });
    const { unmount } = renderWithProviders(createElement(AdminChatPanel));

    expect(getViewedChatSession()).toBe('s1');
    expect(wsState.send).toHaveBeenCalledWith({
      type: 'viewing_session',
      viewingSessionId: 's1',
    });

    wsState.send.mockClear();
    unmount();
    expect(getViewedChatSession()).toBeNull();
    expect(wsState.send).toHaveBeenCalledWith({
      type: 'viewing_session',
      viewingSessionId: null,
    });
  });

  describe('corner window (popup)', () => {
    const popup = (sessionId?: string) => ({
      sessionId,
      onNavigate: vi.fn(),
      onClose: vi.fn(),
    });

    it('shows one column on a wide screen and ignores the page address', async () => {
      mediaState.isXlUp = true;
      routerState.query = { session: 's1' };
      const props = popup();
      ctx();
      renderWithProviders(createElement(AdminChatPanel, { popup: props }));
      expect(screen.getByText('LIST')).toBeVisible();
      expect(screen.queryByText('Select a chat on the left')).toBeNull();
      expect(joinSession).not.toHaveBeenCalled();
      expect(
        screen.queryByRole('button', { name: enMessages.chatBack }),
      ).toBeNull();
      // The list has room for the words
      expect(
        screen.getByRole('button', { name: enMessages.adminPanel }),
      ).toHaveTextContent('Admin panel');
      await userEvent.click(
        screen.getByRole('button', { name: enMessages.close }),
      );
      expect(props.onClose).toHaveBeenCalled();
    });

    it('opens the asked-for chat, and back returns to the list in place', async () => {
      const props = popup('s1');
      const setCurrentSession = vi.fn();
      ctx();
      const { rerender } = renderWithProviders(
        createElement(AdminChatPanel, { popup: props }),
      );
      await waitFor(() => expect(joinSession).toHaveBeenCalledWith('s1'));

      joinSession.mockClear();
      ctx({
        currentSession: { id: 's1', status: 'ACTIVE' },
        setCurrentSession,
      });
      rerender(createElement(AdminChatPanel, { popup: props }));
      expect(screen.getByText('WINDOW')).toBeVisible();
      expect(screen.getByText('LIST')).not.toBeVisible();
      await userEvent.click(
        screen.getByRole('button', { name: enMessages.chatBack }),
      );
      expect(setCurrentSession).toHaveBeenCalledWith(undefined);
      expect(props.onNavigate).toHaveBeenCalledWith(undefined);
    });

    it('has an icon that opens the same chat in the admin panel', async () => {
      const props = popup('s1');
      ctx({ currentSession: { id: 's1', status: 'ACTIVE' } });
      renderWithProviders(createElement(AdminChatPanel, { popup: props }));
      await userEvent.click(
        screen.getByRole('button', { name: enMessages.chatOpenInAdmin }),
      );
      expect(props.onClose).toHaveBeenCalled();
      expect(routerState.push).toHaveBeenCalledWith('/admin/chat?session=s1');
    });
  });

  describe('fullScreen phone mode', () => {
    it('renders the list top bar with h1 title and back button calling onExit', async () => {
      mediaState.isMdUp = false;
      const onExit = vi.fn();
      const user = userEvent.setup();
      ctx({ currentSession: undefined });

      renderWithProviders(
        createElement(AdminChatPanel, { fullScreen: true, onExit }),
        { locale: 'en' },
      );

      expect(
        screen.getByRole('heading', {
          level: 1,
          name: enMessages.adminNavChat,
        }),
      ).toBeInTheDocument();
      const backBtn = screen.getByRole('button', {
        name: enMessages.chatBack,
      });
      await user.click(backBtn);
      expect(onExit).toHaveBeenCalledTimes(1);
    });

    it('pushes shallow URL when picking from the list and calls router.back on back', async () => {
      mediaState.isMdUp = false;
      const user = userEvent.setup();
      const setCurrentSession = vi.fn();
      const session: ChatSession = {
        id: 's1',
        status: 'ACTIVE',
        createdAt: '2026-12-22T10:00:00.000Z',
        updatedAt: '2026-12-22T10:00:00.000Z',
      };

      ctx({ currentSession: undefined, setCurrentSession });
      const { rerender } = renderWithProviders(
        createElement(AdminChatPanel, { fullScreen: true, onExit: vi.fn() }),
        { locale: 'en' },
      );

      // Initial plain-URL mount clears stale currentSession
      expect(setCurrentSession).toHaveBeenCalledWith(undefined);
      setCurrentSession.mockClear();

      // Picking a chat joins and pushes shallow URL; currentSession updating
      // before the URL changes must not be wiped by the plain-URL effect
      joinSession.mockImplementationOnce(async () => {
        ctx({ currentSession: session, setCurrentSession });
        rerender(
          createElement(AdminChatPanel, { fullScreen: true, onExit: vi.fn() }),
        );
        return true;
      });

      await user.click(screen.getByRole('button', { name: 'pick-s1' }));

      expect(routerState.push).toHaveBeenCalledWith(
        '/admin/chat?session=s1',
        undefined,
        { shallow: true },
      );
      expect(routerState.replace).not.toHaveBeenCalled();
      expect(setCurrentSession).not.toHaveBeenCalled();

      routerState.query = { session: 's1' };
      rerender(
        createElement(AdminChatPanel, { fullScreen: true, onExit: vi.fn() }),
      );

      await user.click(
        screen.getByRole('button', { name: enMessages.chatBack }),
      );

      expect(routerState.back).toHaveBeenCalledTimes(1);
      expect(routerState.replace).not.toHaveBeenCalled();
    });

    it('uses router.back when ending a chat picked from the list', async () => {
      mediaState.isMdUp = false;
      const user = userEvent.setup();
      const endSession = vi.fn().mockResolvedValue(undefined);
      const setCurrentSession = vi.fn();
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
      const session: ChatSession = {
        id: 's1',
        status: 'ACTIVE',
        createdAt: '2026-12-22T10:00:00.000Z',
        updatedAt: '2026-12-22T10:00:00.000Z',
      };

      ctx({ currentSession: undefined, endSession, setCurrentSession });
      const { rerender } = renderWithProviders(
        createElement(AdminChatPanel, { fullScreen: true, onExit: vi.fn() }),
        { locale: 'en' },
      );

      await user.click(screen.getByRole('button', { name: 'pick-s1' }));

      routerState.query = { session: 's1' };
      ctx({ currentSession: session, endSession, setCurrentSession });
      rerender(
        createElement(AdminChatPanel, { fullScreen: true, onExit: vi.fn() }),
      );

      await user.click(
        screen.getByRole('button', { name: enMessages.chatEndButton }),
      );

      expect(endSession).toHaveBeenCalledWith('s1');
      expect(routerState.back).toHaveBeenCalledTimes(1);
      expect(routerState.replace).not.toHaveBeenCalled();
      confirmSpy.mockRestore();
    });

    it('replaces /admin/chat and clears currentSession on back from a deep link', async () => {
      mediaState.isMdUp = false;
      routerState.query = { session: 's1' };
      const setCurrentSession = vi.fn();
      const user = userEvent.setup();
      ctx({
        currentSession: { id: 's1', status: 'ACTIVE' },
        setCurrentSession,
      });

      renderWithProviders(
        createElement(AdminChatPanel, { fullScreen: true, onExit: vi.fn() }),
        { locale: 'en' },
      );

      await user.click(
        screen.getByRole('button', { name: enMessages.chatBack }),
      );

      expect(setCurrentSession).toHaveBeenCalledWith(undefined);
      expect(routerState.replace).toHaveBeenCalledWith(
        '/admin/chat',
        undefined,
        { shallow: true },
      );
      expect(routerState.back).not.toHaveBeenCalled();
    });

    it('does not re-join on back while ?session= is still in the URL, and reopens after leaving', async () => {
      mediaState.isMdUp = false;
      routerState.query = { session: 's1' };
      const user = userEvent.setup();
      const session: ChatSession = {
        id: 's1',
        status: 'ACTIVE',
        createdAt: '2026-12-22T10:00:00.000Z',
        updatedAt: '2026-12-22T10:00:00.000Z',
      };

      function StatefulPanel() {
        const [current, setCurrent] = useState<ChatSession | undefined>(
          session,
        );
        ctx({
          currentSession: current,
          setCurrentSession: setCurrent,
          sessions: [session],
        });
        return createElement(AdminChatPanel, {
          fullScreen: true,
          onExit: vi.fn(),
        });
      }

      const { rerender } = renderWithProviders(createElement(StatefulPanel), {
        locale: 'en',
      });

      expect(screen.getByText('WINDOW')).toBeInTheDocument();
      joinSession.mockClear();

      await user.click(
        screen.getByRole('button', { name: enMessages.chatBack }),
      );

      expect(joinSession).not.toHaveBeenCalled();
      expect(screen.queryByText('WINDOW')).toBeNull();
      expect(screen.getByText('LIST')).toBeInTheDocument();

      routerState.query = {};
      rerender(createElement(StatefulPanel));

      routerState.query = { session: 's1' };
      rerender(createElement(StatefulPanel));

      await waitFor(() => expect(joinSession).toHaveBeenCalledTimes(1));
      expect(joinSession).toHaveBeenCalledWith('s1');
    });

    it('clears currentSession when sessionId disappears from URL (phone back button)', () => {
      mediaState.isMdUp = false;
      routerState.query = { session: 's1' };
      const setCurrentSession = vi.fn();
      ctx({
        currentSession: { id: 's1', status: 'ACTIVE' },
        setCurrentSession,
      });

      const { rerender } = renderWithProviders(
        createElement(AdminChatPanel, { fullScreen: true, onExit: vi.fn() }),
        { locale: 'en' },
      );
      expect(setCurrentSession).not.toHaveBeenCalled();

      routerState.query = {};
      rerender(
        createElement(AdminChatPanel, { fullScreen: true, onExit: vi.fn() }),
      );

      expect(setCurrentSession).toHaveBeenCalledWith(undefined);
    });

    it('opens the customer details over the chat on phones', async () => {
      mediaState.isMdUp = false;
      routerState.query = { session: 's1' };
      ctx({
        currentSession: {
          id: 's1',
          status: 'ACTIVE',
          users: [{ id: 'c1', name: 'Leyli', grade: 'FREE' }],
        },
      });
      renderWithProviders(
        createElement(AdminChatPanel, { fullScreen: true, onExit: vi.fn() }),
      );
      expect(screen.queryByText('Leyli')).toBeNull();
      await userEvent.click(
        screen.getByRole('button', { name: enMessages.customerDetails }),
      );
      expect(await screen.findByText('Leyli')).toBeTruthy();
    });

    it('keeps the list mounted but hidden while a chat is open', () => {
      mediaState.isMdUp = false;
      routerState.query = { session: 's1' };
      ctx({ currentSession: { id: 's1', status: 'ACTIVE' } });
      renderWithProviders(
        createElement(AdminChatPanel, { fullScreen: true, onExit: vi.fn() }),
      );
      expect(screen.getByText('WINDOW')).toBeVisible();
      expect(screen.getByText('LIST')).not.toBeVisible();
    });

    it('without fullScreen still uses router.replace when picking a chat and has no list top bar', async () => {
      mediaState.isMdUp = false;
      const user = userEvent.setup();
      ctx({ currentSession: undefined });

      renderWithProviders(createElement(AdminChatPanel), { locale: 'en' });

      expect(
        screen.queryByRole('heading', {
          level: 1,
          name: enMessages.adminNavChat,
        }),
      ).toBeNull();

      await user.click(screen.getByRole('button', { name: 'pick-s1' }));

      expect(routerState.replace).toHaveBeenCalledWith(
        '/admin/chat?session=s1',
        undefined,
        { shallow: true },
      );
      expect(routerState.push).not.toHaveBeenCalled();
    });
  });

  it('passes the clicked session as known to joinSession', async () => {
    const user = userEvent.setup();
    ctx({ currentSession: undefined });

    renderWithProviders(createElement(AdminChatPanel), { locale: 'en' });
    await user.click(screen.getByRole('button', { name: 'pick-s1' }));

    expect(joinSession).toHaveBeenCalledWith(
      's1',
      expect.objectContaining({ id: 's1', status: 'ACTIVE' }),
    );
  });

  it('tries a deep-linked id not in sessions once after sessions load and shows unavailable without retrying on failure', async () => {
    routerState.query = { session: 'closed-missing' };
    joinSession.mockResolvedValue(false);

    ctx({ sessions: [] });
    const { rerender } = renderWithProviders(createElement(AdminChatPanel), {
      locale: 'en',
    });

    // Does not try before sessions have loaded
    expect(joinSession).not.toHaveBeenCalled();

    // Once sessions load (e.g. staff group is present), tries once
    ctx({ sessions: [{ id: STAFF_GROUP_SESSION_ID }] });
    rerender(createElement(AdminChatPanel));

    await waitFor(() => {
      expect(joinSession).toHaveBeenCalledTimes(1);
    });
    expect(joinSession).toHaveBeenCalledWith('closed-missing');
    expect(
      await screen.findByText(enMessages.chatSessionUnavailable),
    ).toBeInTheDocument();

    // Updating sessions must not trigger a retry loop
    ctx({ sessions: [{ id: STAFF_GROUP_SESSION_ID }, { id: 's1' }] });
    rerender(createElement(AdminChatPanel));
    await act(async () => {
      await Promise.resolve();
    });
    expect(joinSession).toHaveBeenCalledTimes(1);

    // Changing the address to another session id tries that new id once
    routerState.query = { session: 'other-missing' };
    rerender(createElement(AdminChatPanel));
    await waitFor(() => {
      expect(joinSession).toHaveBeenCalledTimes(2);
    });
    expect(joinSession).toHaveBeenLastCalledWith('other-missing');
  });

  it('consumes a pending chat order and attaches it when that conversation opens', () => {
    const pendingOrder: ChatOrderRef = {
      id: 'ord-pending',
      orderNumber: '5555',
      status: 'PENDING',
      totalPrice: '120.00',
      createdAt: '2026-12-22T10:00:00.000Z',
      productNames: [JSON.stringify({ en: 'Case' })],
    };
    setPendingChatOrder('s-target', pendingOrder);

    // Opening a different session leaves the pending order untouched
    ctx({ currentSession: { id: 's-other', status: 'ACTIVE' } });
    const { rerender } = renderWithProviders(createElement(AdminChatPanel), {
      locale: 'en',
    });
    expect(mockAttachOrder).not.toHaveBeenCalled();

    // Opening the target session consumes the pending order and attaches it
    ctx({ currentSession: { id: 's-target', status: 'ACTIVE' } });
    rerender(createElement(AdminChatPanel));

    expect(mockAttachOrder).toHaveBeenCalledTimes(1);
    expect(mockAttachOrder).toHaveBeenCalledWith(pendingOrder);
    expect(takePendingChatOrder('s-target')).toBeNull();
  });
});
