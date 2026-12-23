// @vitest-environment jsdom

import { STAFF_GROUP_SESSION_ID } from '@/lib/staffGroupChat';
import ChatHeader, {
  HeaderIconButton,
} from '@/pages/components/chat/ChatHeader';
import type { ChatHeaderPresence } from '@/pages/lib/hooks/useChatHeaderPresence';
import type { ChatSession } from '@/pages/lib/types';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const mockUseChatHeaderPresence =
  vi.fn<(isAdmin: boolean) => ChatHeaderPresence>();

const mockChatContext = {
  isConnected: true,
  onlineUserIds: new Set<string>(),
  isSupportOnline: false,
  currentSession: undefined as ChatSession | undefined,
};

vi.mock('@/pages/lib/ChatContext', () => ({
  useChatContext: () => mockChatContext,
}));

vi.mock('@/pages/lib/hooks/useChatHeaderPresence', () => ({
  useChatHeaderPresence: (isAdmin: boolean) =>
    mockUseChatHeaderPresence(isAdmin),
}));

describe('ChatHeader', () => {
  beforeEach(() => {
    mockUseChatHeaderPresence.mockReturnValue({
      inSession: true,
      showPresence: true,
      online: true,
      statusLabel: 'Online',
      title: 'Customer Support',
    });
  });

  it('renders title and status', () => {
    renderWithProviders(createElement(ChatHeader, { isAdmin: false }));

    expect(screen.getByText('Customer Support')).toBeInTheDocument();
    expect(screen.getByText('Online')).toBeInTheDocument();
    expect(mockUseChatHeaderPresence).toHaveBeenCalledWith(false);
  });

  it('back button calls onBack', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();

    renderWithProviders(createElement(ChatHeader, { isAdmin: false, onBack }));

    await user.click(screen.getByRole('button', { name: 'Back' }));

    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('no back button without onBack', () => {
    renderWithProviders(createElement(ChatHeader, { isAdmin: true }));

    expect(
      screen.queryByRole('button', { name: 'Back' }),
    ).not.toBeInTheDocument();
  });

  it('renders actions and HeaderIconButton link/button variants', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();

    renderWithProviders(
      createElement(ChatHeader, {
        isAdmin: false,
        actions: createElement(
          'div',
          null,
          // HeaderIconButtonProps requires children, so they go in the props
          // object for createElement's overload to type-check.
          // eslint-disable-next-line react/no-children-prop
          createElement(HeaderIconButton, {
            'aria-label': 'Call',
            href: 'tel:+99361000000',
            children: createElement('span', null, 'phone'),
          }),
          // eslint-disable-next-line react/no-children-prop
          createElement(HeaderIconButton, {
            'aria-label': 'Expand',
            onClick: onAction,
            children: createElement('span', null, 'expand'),
          }),
        ),
      }),
    );

    const link = screen.getByRole('link', { name: 'Call' });
    expect(link).toHaveAttribute('href', 'tel:+99361000000');

    await user.click(screen.getByRole('button', { name: 'Expand' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('hides status line for staff group when connected and shows it when connecting', () => {
    mockUseChatHeaderPresence.mockReturnValue({
      inSession: true,
      showPresence: true,
      isStaffGroup: true,
      online: false,
      statusLabel: '',
      title: 'Admin chat',
    });

    const { rerender } = renderWithProviders(
      createElement(ChatHeader, { isAdmin: true }),
    );

    expect(screen.getByText('Admin chat')).toBeInTheDocument();
    expect(screen.queryByText('Online')).not.toBeInTheDocument();
    expect(screen.queryByText('Offline')).not.toBeInTheDocument();
    expect(screen.queryByText('Connecting…')).not.toBeInTheDocument();

    mockUseChatHeaderPresence.mockReturnValue({
      inSession: true,
      showPresence: true,
      isStaffGroup: true,
      online: false,
      statusLabel: 'Connecting…',
      title: 'Admin chat',
    });

    rerender(createElement(ChatHeader, { isAdmin: true }));
    expect(screen.getByText('Connecting…')).toBeInTheDocument();
  });
});

describe('useChatHeaderPresence (staff group)', () => {
  beforeEach(() => {
    mockChatContext.isConnected = true;
    mockChatContext.onlineUserIds = new Set();
    mockChatContext.isSupportOnline = false;
    mockChatContext.currentSession = undefined;
  });

  it('returns staff group title, no online dot, and status only when disconnected', async () => {
    const { useChatHeaderPresence } = await vi.importActual<
      typeof import('@/pages/lib/hooks/useChatHeaderPresence')
    >('@/pages/lib/hooks/useChatHeaderPresence');

    let result: ChatHeaderPresence | undefined;
    const Probe = (): null => {
      result = useChatHeaderPresence(true);
      return null;
    };

    mockChatContext.currentSession = {
      id: STAFF_GROUP_SESSION_ID,
      status: 'ACTIVE',
      createdAt: '2026-12-22T08:00:00Z',
      updatedAt: '2026-12-22T09:00:00Z',
      users: [],
    };
    mockChatContext.isConnected = true;

    const { rerender } = renderWithProviders(createElement(Probe));
    expect(result).toEqual({
      inSession: true,
      showPresence: true,
      isStaffGroup: true,
      online: false,
      statusLabel: '',
      title: 'Admin chat',
    });

    mockChatContext.isConnected = false;
    rerender(createElement(Probe));
    expect(result).toEqual({
      inSession: true,
      showPresence: true,
      isStaffGroup: true,
      online: false,
      statusLabel: 'Connecting…',
      title: 'Admin chat',
    });
  });
});
