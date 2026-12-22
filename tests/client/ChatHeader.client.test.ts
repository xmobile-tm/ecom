// @vitest-environment jsdom

import ChatHeader, {
  HeaderIconButton,
} from '@/pages/components/chat/ChatHeader';
import type { ChatHeaderPresence } from '@/pages/lib/hooks/useChatHeaderPresence';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const mockUseChatHeaderPresence =
  vi.fn<(isAdmin: boolean) => ChatHeaderPresence>();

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
});
