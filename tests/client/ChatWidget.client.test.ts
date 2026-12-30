// @vitest-environment jsdom

import ChatWidget from '@/pages/components/chat/ChatWidget';
import { useChatContext } from '@/pages/lib/ChatContext';
import { useNotificationContext } from '@/pages/lib/NotificationContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const routerState = vi.hoisted(() => ({ pathname: '/', push: vi.fn() }));
const mockOpenChatPopup = vi.hoisted(() => vi.fn());

vi.mock('next/router', () => ({
  useRouter: () => ({
    pathname: routerState.pathname,
    push: routerState.push,
  }),
}));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/ChatContext', () => ({ useChatContext: vi.fn() }));
vi.mock('@/pages/lib/NotificationContext', () => ({
  useNotificationContext: vi.fn(),
}));
vi.mock('@/pages/lib/PlatformContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/PlatformContext')>()),
  usePlatform: vi.fn(),
}));

const renderAs = (
  grade: string | null,
  platform: 'web' | 'mobile' = 'web',
  opts: {
    isChatPopupOpen?: boolean;
    notifications?: Array<{ id: string; type: string; isRead: boolean }>;
  } = {},
) => {
  vi.mocked(usePlatform).mockReturnValue(platform);
  vi.mocked(useUserContext).mockReturnValue({
    user: grade ? { id: 'u', grade } : undefined,
  } as never);
  vi.mocked(useChatContext).mockReturnValue({
    isChatPopupOpen: opts.isChatPopupOpen ?? false,
    openChatPopup: mockOpenChatPopup,
  } as never);
  vi.mocked(useNotificationContext).mockReturnValue({
    notifications: opts.notifications ?? [],
  } as never);
  return renderWithProviders(createElement(ChatWidget));
};

describe('ChatWidget', () => {
  beforeEach(() => {
    routerState.pathname = '/';
    routerState.push.mockClear();
    mockOpenChatPopup.mockClear();
  });

  it('shows the bubble on web to customers on / and opens the popup on click', async () => {
    const user = userEvent.setup();
    renderAs('FREE', 'web');
    const button = screen.getByLabelText('chat');
    expect(button).toBeTruthy();

    await user.click(button);
    expect(mockOpenChatPopup).toHaveBeenCalledWith(undefined);
    expect(routerState.push).not.toHaveBeenCalled();
  });

  it('shows the bubble on web to guests on / and routes to sign-in on click', async () => {
    const user = userEvent.setup();
    renderAs(null, 'web');
    const button = screen.getByLabelText('chat');
    expect(button).toBeTruthy();

    await user.click(button);
    expect(routerState.push).toHaveBeenCalledWith('/user/signin');
    expect(mockOpenChatPopup).not.toHaveBeenCalled();
  });

  it('hides the bubble while the chat popup is open', () => {
    renderAs('FREE', 'web', { isChatPopupOpen: true });
    expect(screen.queryByLabelText('chat')).toBeNull();
  });

  it('shows unread CHAT_MESSAGE count badge and hides it at 0 or for guests', () => {
    renderAs('FREE', 'web', {
      notifications: [
        { id: '1', type: 'CHAT_MESSAGE', isRead: false },
        { id: '2', type: 'CHAT_MESSAGE', isRead: false },
        { id: '3', type: 'CHAT_MESSAGE', isRead: true },
        { id: '4', type: 'ORDER_STATUS_UPDATE', isRead: false },
      ],
    });
    const button = screen.getByLabelText('chat');
    expect(within(button).getByText('2')).toBeInTheDocument();
  });

  it('shows no badge count when unread chat count is 0 or for guests', () => {
    const { rerender } = renderAs('FREE', 'web', {
      notifications: [{ id: '1', type: 'CHAT_MESSAGE', isRead: true }],
    });
    expect(within(screen.getByLabelText('chat')).queryByText('0')).toBeNull();

    vi.mocked(useUserContext).mockReturnValue({ user: undefined } as never);
    vi.mocked(useNotificationContext).mockReturnValue({
      notifications: [{ id: '1', type: 'CHAT_MESSAGE', isRead: false }],
    } as never);
    rerender(createElement(ChatWidget));
    expect(within(screen.getByLabelText('chat')).queryByText('1')).toBeNull();
  });

  it.each([
    ['customers', 'FREE'],
    ['guests', null],
  ])('hides the bubble on /chat for %s', (_label, grade) => {
    routerState.pathname = '/chat';
    renderAs(grade, 'web');
    expect(screen.queryByLabelText('chat')).toBeNull();
  });

  it.each(['ADMIN', 'SUPERUSER'])('shows the bubble on web for %s', (grade) => {
    renderAs(grade, 'web');
    expect(screen.getByLabelText('chat')).toBeInTheDocument();
  });

  it.each([
    ['customers', 'FREE'],
    ['guests', null],
    ['ADMIN', 'ADMIN'],
    ['SUPERUSER', 'SUPERUSER'],
  ])('hides the bubble on mobile for %s', (_label, grade) => {
    renderAs(grade, 'mobile');
    expect(screen.queryByLabelText('chat')).toBeNull();
  });
});
