// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import ChatPage from '@/pages/chat/index.page';
import { useChatContext } from '@/pages/lib/ChatContext';
import { SUPPORT_PHONES } from '@/pages/lib/constants';
import type { ChatOrderRef, ChatSession } from '@/pages/lib/types';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const routerState = vi.hoisted(() => ({
  query: {} as Record<string, string>,
  isReady: true,
  replace: vi.fn(),
  push: vi.fn(),
  back: vi.fn(),
}));
const mediaState = vi.hoisted(() => ({
  isDesktop: true,
}));
const userState = vi.hoisted(() => ({
  user: { id: 'cust-1', grade: 'FREE', name: 'Customer' } as {
    id: string;
    grade: string;
    name: string;
  } | null,
  isLoading: false,
  accessToken: 'tok-cust',
}));
const mockAttachOrder = vi.hoisted(() => vi.fn());
const mockMarkSessionAsRead = vi.hoisted(() =>
  vi.fn().mockResolvedValue(undefined),
);

vi.mock('next/router', () => ({
  useRouter: () => ({
    pathname: '/chat',
    isReady: routerState.isReady,
    query: routerState.query,
    locale: 'en',
    replace: routerState.replace,
    push: routerState.push,
    back: routerState.back,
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
    showPresence: true,
    online: true,
    statusLabel: 'Online',
    title: 'Support Chat',
  }),
}));
vi.mock('@/pages/lib/hooks/useSessionClosedNotice', () => ({
  useSessionClosedNotice: () => ({ open: false, close: vi.fn() }),
}));
vi.mock('@/pages/lib/useVisualViewport', () => ({
  useVisualViewport: (): null => null,
}));
vi.mock('@/pages/components/Layout', async () => {
  const react = await vi.importActual<typeof import('react')>('react');
  const MockLayout = ({ children }: { children: ReactNode }) =>
    react.createElement('div', { 'data-testid': 'shop-layout' }, children);
  MockLayout.displayName = 'MockLayout';
  return { default: MockLayout };
});
vi.mock('@/pages/components/chat/ChatSessionList', async () => {
  const react = await vi.importActual<typeof import('react')>('react');
  const MockChatSessionList = () => react.createElement('div', null, 'LIST');
  MockChatSessionList.displayName = 'MockChatSessionList';
  return { default: MockChatSessionList };
});
vi.mock('@/pages/components/chat/ChatWindow', async () => {
  const react = await vi.importActual<typeof import('react')>('react');
  const MockChatWindow = react.forwardRef((_props, ref) => {
    react.useImperativeHandle(ref, () => ({ attachOrder: mockAttachOrder }));
    return react.createElement('div', null, 'WINDOW');
  });
  MockChatWindow.displayName = 'MockChatWindow';
  return { default: MockChatWindow };
});
vi.mock('@mui/material', async (orig) => ({
  ...(await orig<typeof import('@mui/material')>()),
  useMediaQuery: () => mediaState.isDesktop,
}));

const sampleOrder: ChatOrderRef = {
  id: 'ord-chat-1',
  orderNumber: '3301',
  status: 'IN_PROGRESS',
  totalPrice: '250',
  createdAt: '2026-12-22T10:00:00.000Z',
  productNames: [JSON.stringify({ en: 'AirPods' })],
};

const activeSession: ChatSession = {
  id: 'sess-1',
  status: 'ACTIVE',
  createdAt: '2026-12-22T10:00:00.000Z',
  updatedAt: '2026-12-22T10:00:00.000Z',
};

const mockChatCtx = (overrides: Record<string, unknown> = {}) =>
  vi.mocked(useChatContext).mockReturnValue({
    isConnected: true,
    currentSession: undefined,
    createSession: vi.fn(),
    setCurrentSession: vi.fn(),
    endSession: vi.fn(),
    loadSessions: vi.fn().mockResolvedValue([]),
    loadMessages: vi.fn(),
    sessions: [],
    joinSession: vi.fn().mockResolvedValue(true),
    messages: [],
    ...overrides,
  } as never);

describe('ChatPage', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    routerState.query = {};
    routerState.isReady = true;
    routerState.replace.mockClear();
    routerState.push.mockClear();
    routerState.back.mockClear();
    mediaState.isDesktop = true;
    userState.user = { id: 'cust-1', grade: 'FREE', name: 'Customer' };
    userState.isLoading = false;
    userState.accessToken = 'tok-cust';
    mockAttachOrder.mockClear();
    mockMarkSessionAsRead.mockClear();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: [sampleOrder] }),
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('renders desktop customer inside Layout with side panel, no back button, and forwards attachOrder to ChatWindow', async () => {
    const user = userEvent.setup();
    mockChatCtx({ currentSession: activeSession, sessions: [activeSession] });

    renderWithProviders(createElement(ChatPage), { locale: 'en' });

    expect(screen.getByTestId('shop-layout')).toBeInTheDocument();
    expect(screen.getByText('WINDOW')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: enMessages.chatBack }),
    ).toBeNull();
    expect(
      screen.queryByRole('link', { name: SUPPORT_PHONES[0].display }),
    ).toBeNull();
    expect(
      screen.getByRole('heading', { name: enMessages.myOrders }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: enMessages.supportPhoneLabel }),
    ).toBeInTheDocument();

    const attachBtn = await screen.findByRole('button', {
      name: `${enMessages.chatAttachOrder} #3301`,
    });
    await user.click(attachBtn);
    expect(mockAttachOrder).toHaveBeenCalledTimes(1);
    expect(mockAttachOrder).toHaveBeenCalledWith(sampleOrder);
  });

  it('renders phone customer without Layout or side panel, with back button and header phone link', () => {
    mediaState.isDesktop = false;
    mockChatCtx({ currentSession: activeSession, sessions: [activeSession] });

    renderWithProviders(createElement(ChatPage), { locale: 'en' });

    expect(screen.queryByTestId('shop-layout')).toBeNull();
    expect(
      screen.queryByRole('heading', { name: enMessages.myOrders }),
    ).toBeNull();
    expect(
      screen.queryByRole('heading', { name: enMessages.supportPhoneLabel }),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    expect(
      screen.getByRole('button', { name: enMessages.chatBack }),
    ).toBeInTheDocument();
    const phoneLink = screen.getByRole('link', {
      name: SUPPORT_PHONES[0].display,
    });
    expect(phoneLink).toHaveAttribute('href', `tel:${SUPPORT_PHONES[0].dial}`);
  });

  it('keeps full-screen view without Layout for staff on desktop', () => {
    mediaState.isDesktop = true;
    userState.user = { id: 'admin-1', grade: 'ADMIN', name: 'Admin' };
    mockChatCtx({ currentSession: activeSession, sessions: [activeSession] });

    renderWithProviders(createElement(ChatPage), { locale: 'en' });

    expect(screen.queryByTestId('shop-layout')).toBeNull();
    expect(
      screen.queryByRole('heading', { name: enMessages.supportPhoneLabel }),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows start button and support phones without orders on desktop when there is no session', () => {
    mediaState.isDesktop = true;
    mockChatCtx({ currentSession: undefined, sessions: [] });

    renderWithProviders(createElement(ChatPage), { locale: 'en' });

    expect(screen.getByTestId('shop-layout')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: enMessages.chatStartChatButton }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: enMessages.supportPhoneLabel }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: enMessages.myOrders }),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not pass session to the side panel when sessionError is present', async () => {
    mediaState.isDesktop = true;
    routerState.query = { sessionId: 'missing-session' };
    mockChatCtx({
      currentSession: activeSession,
      sessions: [],
      loadSessions: vi.fn().mockResolvedValue([]),
    });

    renderWithProviders(createElement(ChatPage), { locale: 'en' });

    await waitFor(() => {
      expect(
        screen.getByText(enMessages.chatSessionUnavailable),
      ).toBeInTheDocument();
    });
    expect(
      screen.queryByRole('heading', { name: enMessages.myOrders }),
    ).toBeNull();
    expect(
      screen.getByRole('heading', { name: enMessages.supportPhoneLabel }),
    ).toBeInTheDocument();
  });
});
