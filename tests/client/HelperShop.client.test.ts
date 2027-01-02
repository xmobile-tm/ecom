// @vitest-environment jsdom

// On the shop a Helper is a customer, except that they can't open a support chat
// yet, so every way into it is hidden.
import Footer from '@/pages/components/Footer';
import NotificationMenu from '@/pages/components/NotificationMenu';
import { useCategoryContext } from '@/pages/lib/CategoryContext';
import { useNotificationContext } from '@/pages/lib/NotificationContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useProductContext } from '@/pages/lib/ProductContext';
import type { InAppNotification } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import SupportPage from '@/pages/support.page';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import mockRouter from 'next-router-mock';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('@/pages/lib/CategoryContext', () => ({
  useCategoryContext: vi.fn(),
}));
vi.mock('@/pages/lib/NotificationContext', () => ({
  useNotificationContext: vi.fn(),
}));
vi.mock('@/pages/lib/PlatformContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/PlatformContext')>()),
  usePlatform: vi.fn(),
}));
vi.mock('@/pages/lib/ProductContext', () => ({ useProductContext: vi.fn() }));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/components/Layout', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));

const signInAs = (grade: string) => {
  vi.mocked(useUserContext).mockReturnValue({
    user: { id: 'u1', grade },
    accessToken: 'token',
    isLoading: false,
  } as never);
};

const chatLinks = () =>
  screen
    .queryAllByRole('link')
    .filter((a) => a.getAttribute('href') === '/chat');

const notification: InAppNotification = {
  id: 'n1',
  userId: 'u1',
  type: 'CHAT_MESSAGE',
  content: 'Hello from chat',
  title: 'Chat',
  isRead: false,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  sessionId: 'sess-1',
};

const markAsRead = vi.fn().mockResolvedValue(undefined);
const markSessionAsRead = vi.fn().mockResolvedValue(undefined);
const onClose = vi.fn();

const openMenu = (notifications: InAppNotification[]) => {
  vi.mocked(useNotificationContext).mockReturnValue({
    notifications,
    unreadCount: notifications.length,
    isLoading: false,
    hasMore: false,
    loadNotifications: vi.fn(),
    markAsRead,
    markSessionAsRead,
  } as never);
  renderWithProviders(
    createElement(NotificationMenu, {
      anchorEl: document.body,
      open: true,
      onClose,
    }),
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRouter.setCurrentUrl('/support');
  vi.mocked(usePlatform).mockReturnValue('web');
  vi.mocked(useNotificationContext).mockReturnValue({
    notifications: [],
  } as never);
  vi.mocked(useCategoryContext).mockReturnValue({
    categories: [],
    setSelectedCategoryId: vi.fn(),
  } as never);
  vi.mocked(useProductContext).mockReturnValue({
    setProducts: vi.fn(),
  } as never);
});

describe.each([
  ['FREE', 1],
  ['HELPER', 0],
])('support chat links for %s', (grade, count) => {
  beforeEach(() => signInAs(grade));

  it('footer', () => {
    renderWithProviders(createElement(Footer));

    expect(chatLinks()).toHaveLength(count);
    // The rest of the help column stays.
    expect(
      screen
        .getAllByRole('link')
        .some((a) => a.getAttribute('href') === '/orders'),
    ).toBe(true);
  });

  it.each(['web', 'mobile'] as const)('support page on %s', (platform) => {
    vi.mocked(usePlatform).mockReturnValue(platform);
    renderWithProviders(createElement(SupportPage));

    expect(chatLinks()).toHaveLength(count);
  });
});

describe('a Helper chat notification', () => {
  beforeEach(() => signInAs('HELPER'));

  it('is marked read without opening the chat', async () => {
    openMenu([notification]);

    await userEvent.setup().click(screen.getByText('Hello from chat'));

    expect(markAsRead).toHaveBeenCalledWith(['n1']);
    expect(onClose).toHaveBeenCalled();
    expect(mockRouter.asPath).toBe('/support');
  });

  it('does the same for a group of messages', async () => {
    openMenu([notification, { ...notification, id: 'n2', content: 'Second' }]);

    await userEvent.setup().click(screen.getByText('Chat'));

    expect(markSessionAsRead).toHaveBeenCalledWith('sess-1');
    expect(mockRouter.asPath).toBe('/support');
  });
});
