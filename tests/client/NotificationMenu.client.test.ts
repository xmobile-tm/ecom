// @vitest-environment jsdom

import NotificationMenu from '@/pages/components/NotificationMenu';
import { useChatContext } from '@/pages/lib/ChatContext';
import { useNotificationContext } from '@/pages/lib/NotificationContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useUserContext } from '@/pages/lib/UserContext';
import type { InAppNotification } from '@/pages/lib/types';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import mockRouter from 'next-router-mock';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const mockOpenChatPopup = vi.hoisted(() => vi.fn());

vi.mock('@/pages/lib/NotificationContext', () => ({
  useNotificationContext: vi.fn(),
}));

vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: vi.fn(),
}));

vi.mock('@/pages/lib/ChatContext', () => ({
  useChatContext: vi.fn(),
}));

vi.mock('@/pages/lib/PlatformContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/PlatformContext')>()),
  usePlatform: vi.fn(),
}));

function makeNotification(
  overrides: Partial<InAppNotification> = {},
): InAppNotification {
  const now = new Date().toISOString();
  return {
    id: 'n1',
    userId: 'u1',
    type: 'CHAT_MESSAGE',
    content: 'Hello from chat',
    title: 'Chat',
    isRead: false,
    createdAt: now,
    updatedAt: now,
    sessionId: 'sess-1',
    ...overrides,
  };
}

describe('NotificationMenu', () => {
  const onClose = vi.fn();
  const markAsRead = vi.fn().mockResolvedValue(undefined);
  const markSessionAsRead = vi.fn().mockResolvedValue(undefined);
  const loadNotifications = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    mockRouter.setCurrentUrl('/');
    mockRouter.locale = 'tk';
    vi.clearAllMocks();

    vi.mocked(usePlatform).mockReturnValue('web');
    vi.mocked(useChatContext).mockReturnValue({
      openChatPopup: mockOpenChatPopup,
    } as never);

    vi.mocked(useUserContext).mockReturnValue({
      user: { id: 'u1', grade: 'FREE' } as never,
      setUser: vi.fn(),
      accessToken: 'token',
      setAccessToken: vi.fn(),
      isLoading: false,
    });

    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [],
      unreadCount: 0,
      isLoading: false,
      hasMore: false,
      loadNotifications,
      markAsRead,
      refreshUnreadCount: vi.fn(),
      markSessionAsRead,
    });
  });

  it('shows empty state when there are no notifications', () => {
    const anchor = document.createElement('div');
    document.body.appendChild(anchor);

    renderWithProviders(
      createElement(NotificationMenu, {
        anchorEl: anchor,
        open: true,
        onClose,
      }),
    );

    expect(screen.getByText('No notifications')).toBeInTheDocument();
  });

  it('marks a single unread item read and opens the chat popup on web without navigating', async () => {
    const user = userEvent.setup();
    const notification = makeNotification();
    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [notification],
      unreadCount: 1,
      isLoading: false,
      hasMore: false,
      loadNotifications,
      markAsRead,
      refreshUnreadCount: vi.fn(),
      markSessionAsRead,
    });

    const anchor = document.createElement('div');
    document.body.appendChild(anchor);

    renderWithProviders(
      createElement(NotificationMenu, {
        anchorEl: anchor,
        open: true,
        onClose,
      }),
    );

    await user.click(screen.getByText('Hello from chat'));

    expect(markAsRead).toHaveBeenCalledWith([notification.id]);
    expect(onClose).toHaveBeenCalled();
    expect(mockOpenChatPopup).toHaveBeenCalledWith('sess-1');
    expect(mockRouter.asPath).toBe('/');
  });

  it('marks a grouped chat session read and opens the popup on web without navigating', async () => {
    const user = userEvent.setup();
    const first = makeNotification({ id: 'n1', content: 'First' });
    const second = makeNotification({ id: 'n2', content: 'Latest reply' });
    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [second, first],
      unreadCount: 2,
      isLoading: false,
      hasMore: false,
      loadNotifications,
      markAsRead,
      refreshUnreadCount: vi.fn(),
      markSessionAsRead,
    });

    const anchor = document.createElement('div');
    document.body.appendChild(anchor);

    renderWithProviders(
      createElement(NotificationMenu, {
        anchorEl: anchor,
        open: true,
        onClose,
      }),
    );

    await user.click(screen.getByText('Latest reply'));

    expect(markSessionAsRead).toHaveBeenCalledWith('sess-1');
    expect(onClose).toHaveBeenCalled();
    expect(mockOpenChatPopup).toHaveBeenCalledWith('sess-1');
    expect(mockRouter.asPath).toBe('/');
  });

  it('navigates to /chat on mobile when a chat notification is opened', async () => {
    const user = userEvent.setup();
    vi.mocked(usePlatform).mockReturnValue('mobile');
    const notification = makeNotification();
    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [notification],
      unreadCount: 1,
      isLoading: false,
      hasMore: false,
      loadNotifications,
      markAsRead,
      refreshUnreadCount: vi.fn(),
      markSessionAsRead,
    });

    renderWithProviders(
      createElement(NotificationMenu, {
        anchorEl: null,
        open: true,
        onClose,
      }),
    );

    await user.click(screen.getByText('Hello from chat'));

    expect(markAsRead).toHaveBeenCalledWith([notification.id]);
    expect(onClose).toHaveBeenCalled();
    expect(mockOpenChatPopup).not.toHaveBeenCalled();
    expect(mockRouter.asPath).toBe('/chat?sessionId=sess-1');
  });

  it('navigates to the order page for order status notifications', async () => {
    const user = userEvent.setup();
    const notification = makeNotification({
      id: 'ord-n',
      type: 'ORDER_STATUS_UPDATE',
      orderId: 'order-42',
      sessionId: null,
      isRead: true,
    });
    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [notification],
      unreadCount: 0,
      isLoading: false,
      hasMore: false,
      loadNotifications,
      markAsRead,
      refreshUnreadCount: vi.fn(),
      markSessionAsRead,
    });

    const anchor = document.createElement('div');
    document.body.appendChild(anchor);

    renderWithProviders(
      createElement(NotificationMenu, {
        anchorEl: anchor,
        open: true,
        onClose,
      }),
    );

    await user.click(screen.getByText('Hello from chat'));

    expect(markAsRead).not.toHaveBeenCalled();
    expect(mockRouter.asPath).toBe('/orders/order-42');
  });

  it('marks all unread notifications when "Mark all as read" is clicked', async () => {
    const user = userEvent.setup();
    const a = makeNotification({ id: 'a', content: 'A' });
    const b = makeNotification({ id: 'b', content: 'B' });
    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [a, b],
      unreadCount: 2,
      isLoading: false,
      hasMore: false,
      loadNotifications,
      markAsRead,
      refreshUnreadCount: vi.fn(),
      markSessionAsRead,
    });

    const anchor = document.createElement('div');
    document.body.appendChild(anchor);

    renderWithProviders(
      createElement(NotificationMenu, {
        anchorEl: anchor,
        open: true,
        onClose,
      }),
    );

    await user.click(screen.getByText('Mark all as read'));

    expect(markAsRead).toHaveBeenCalledWith(['a', 'b']);
  });
});
