// @vitest-environment jsdom

import enMessages from '@/i18n/en.json';
import ChatPopup from '@/pages/components/chat/ChatPopup';
import { useChatContext } from '@/pages/lib/ChatContext';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const routerState = vi.hoisted(() => ({ pathname: '/' }));
const mockCloseChatPopup = vi.hoisted(() => vi.fn());
const mockOpenChatPopup = vi.hoisted(() => vi.fn());
const mockCustomerChatProps = vi.hoisted(() => vi.fn());
const mockAdminChatProps = vi.hoisted(() => vi.fn());

vi.mock('next/router', () => ({
  useRouter: () => ({ pathname: routerState.pathname }),
}));
vi.mock('@/pages/lib/ChatContext', () => ({ useChatContext: vi.fn() }));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));
vi.mock('@/pages/lib/PlatformContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pages/lib/PlatformContext')>()),
  usePlatform: vi.fn(),
}));
vi.mock('@/pages/components/admin/AdminChatPanel', () => ({
  default: (props: object) => {
    mockAdminChatProps(props);
    return createElement('div', { 'data-testid': 'admin-chat' });
  },
}));
vi.mock('@/pages/components/chat/CustomerChat', async () => {
  const react = await vi.importActual<typeof import('react')>('react');
  const reactDom =
    await vi.importActual<typeof import('react-dom')>('react-dom');
  const MockCustomerChat = (props: {
    requestedSessionId?: string;
    onClose?: () => void;
  }) => {
    mockCustomerChatProps(props);
    return react.createElement(
      'div',
      { 'data-testid': 'customer-chat' },
      react.createElement('input', { 'aria-label': 'inside-input' }),
      react.createElement(
        'button',
        {
          type: 'button',
          'aria-label': 'prevent-escape-btn',
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key === 'Escape') e.preventDefault();
          },
        },
        'keep',
      ),
      react.createElement(
        'button',
        {
          type: 'button',
          'aria-label': enMessages.close,
          onClick: props.onClose,
        },
        'X',
      ),
      reactDom.createPortal(
        react.createElement(
          'button',
          { type: 'button', 'aria-label': 'portalled-dialog-btn' },
          'portal',
        ),
        document.body,
      ),
    );
  };
  MockCustomerChat.displayName = 'MockCustomerChat';
  return { default: MockCustomerChat };
});

const setup = ({
  open = true,
  sessionId = undefined as string | undefined,
  grade = 'FREE' as string | null,
  platform = 'web' as 'web' | 'mobile',
  pathname = '/',
} = {}) => {
  routerState.pathname = pathname;
  vi.mocked(usePlatform).mockReturnValue(platform);
  vi.mocked(useUserContext).mockReturnValue({
    user: grade ? { id: 'u1', grade } : undefined,
  } as never);
  vi.mocked(useChatContext).mockReturnValue({
    isChatPopupOpen: open,
    chatPopupSessionId: sessionId,
    openChatPopup: mockOpenChatPopup,
    closeChatPopup: mockCloseChatPopup,
  } as never);
};

describe('ChatPopup', () => {
  beforeEach(() => {
    mockCloseChatPopup.mockClear();
    mockCustomerChatProps.mockClear();
    setup();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders null when closed, for guests, or on mobile', () => {
    setup({ open: false });
    const { rerender } = renderWithProviders(createElement(ChatPopup), {
      locale: 'en',
    });
    expect(screen.queryByRole('dialog')).toBeNull();

    setup({ grade: null });
    rerender(createElement(ChatPopup));
    expect(screen.queryByRole('dialog')).toBeNull();

    setup({ platform: 'mobile' });
    rerender(createElement(ChatPopup));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each(['ADMIN', 'SUPERUSER'])('gives %s the staff chat', async (grade) => {
    setup({ grade, sessionId: 's7' });
    renderWithProviders(createElement(ChatPopup), { locale: 'en' });
    expect(await screen.findByTestId('admin-chat')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Chat' })).toBeInTheDocument();
    expect(screen.queryByTestId('customer-chat')).toBeNull();
    const { popup } = mockAdminChatProps.mock.lastCall![0];
    expect(popup.sessionId).toBe('s7');
    popup.onClose();
    expect(mockCloseChatPopup).toHaveBeenCalled();
    popup.onNavigate('s8');
    expect(mockOpenChatPopup).toHaveBeenCalledWith('s8');
  });

  it.each([
    '/admin',
    '/admin/chat',
    '/user/signin',
    '/user/signup',
    '/oauth',
    '/oauth/authorize',
    '/app',
    '/app/store',
    '/chat',
  ])('returns null on hidden route %s', (pathname) => {
    setup({ pathname });
    renderWithProviders(createElement(ChatPopup), { locale: 'en' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays visible on /appliances (whole-segment match for /app)', async () => {
    setup({ pathname: '/appliances', sessionId: 'sess-5' });
    renderWithProviders(createElement(ChatPopup), { locale: 'en' });

    const dialog = screen.getByRole('dialog', {
      name: enMessages.chatCustomerSupport,
    });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveFocus();

    await screen.findByTestId('customer-chat');
    expect(mockCustomerChatProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        requestedSessionId: 'sess-5',
        onClose: mockCloseChatPopup,
      }),
    );
  });

  it('closes when clicking X or pressing Escape inside its own DOM', async () => {
    const user = userEvent.setup();
    renderWithProviders(createElement(ChatPopup), { locale: 'en' });

    await screen.findByTestId('customer-chat');

    await user.click(screen.getByRole('button', { name: enMessages.close }));
    expect(mockCloseChatPopup).toHaveBeenCalledTimes(1);

    mockCloseChatPopup.mockClear();
    const input = screen.getByLabelText('inside-input');
    input.focus();
    await user.keyboard('{Escape}');
    expect(mockCloseChatPopup).toHaveBeenCalledTimes(1);
  });

  it('does not close on Escape from outside its DOM, from a portal, or when defaultPrevented', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      createElement(
        'div',
        null,
        createElement('button', { type: 'button' }, 'outside-btn'),
        createElement(ChatPopup),
      ),
      { locale: 'en' },
    );

    await screen.findByTestId('customer-chat');

    // Escape on an element outside the popup
    const outsideBtn = screen.getByRole('button', { name: 'outside-btn' });
    outsideBtn.focus();
    await user.keyboard('{Escape}');
    expect(mockCloseChatPopup).not.toHaveBeenCalled();

    // Escape inside a portalled child (bubbles through React, outside popup DOM)
    const portalledBtn = screen.getByLabelText('portalled-dialog-btn');
    fireEvent.keyDown(portalledBtn, { key: 'Escape' });
    expect(mockCloseChatPopup).not.toHaveBeenCalled();

    // Escape whose default was prevented by an inner control
    const preventBtn = screen.getByLabelText('prevent-escape-btn');
    fireEvent.keyDown(preventBtn, { key: 'Escape' });
    expect(mockCloseChatPopup).not.toHaveBeenCalled();
  });
});
