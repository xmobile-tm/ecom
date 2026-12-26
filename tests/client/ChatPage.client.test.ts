// @vitest-environment jsdom

import ChatPage from '@/pages/chat/index.page';
import { useChatContext } from '@/pages/lib/ChatContext';
import { hasInAppHistory } from '@/pages/lib/inAppHistory';
import { theme } from '@/pages/lib/utils';
import { ThemeProvider } from '@mui/material/styles';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
const mockOpenChatPopup = vi.hoisted(() => vi.fn());
const mockCustomerChatRender = vi.hoisted(() => vi.fn());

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
vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => userState,
}));
vi.mock('@/pages/lib/useVisualViewport', () => ({
  useVisualViewport: (): null => null,
}));
vi.mock('@/pages/lib/inAppHistory', () => ({
  hasInAppHistory: vi.fn(() => false),
}));
vi.mock('@/pages/components/chat/CustomerChat', async () => {
  const react = await vi.importActual<typeof import('react')>('react');
  const MockCustomerChat = (props: {
    requestedSessionId?: string;
    onSessionChange?: (id: string) => void;
    onBack?: () => void;
  }) => {
    mockCustomerChatRender(props);
    return react.createElement(
      'div',
      { 'data-testid': 'customer-chat' },
      react.createElement(
        'button',
        { type: 'button', onClick: props.onBack },
        'back-btn',
      ),
      react.createElement(
        'button',
        {
          type: 'button',
          onClick: () => props.onSessionChange?.('sess-next'),
        },
        'change-session-btn',
      ),
    );
  };
  MockCustomerChat.displayName = 'MockCustomerChat';
  return { default: MockCustomerChat };
});
vi.mock('@mui/material', async (orig) => ({
  ...(await orig<typeof import('@mui/material')>()),
  useMediaQuery: () => mediaState.isDesktop,
}));

describe('ChatPage', () => {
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
    mockOpenChatPopup.mockClear();
    mockCustomerChatRender.mockClear();
    vi.mocked(hasInAppHistory).mockReturnValue(false);
    vi.mocked(useChatContext).mockReturnValue({
      openChatPopup: mockOpenChatPopup,
    } as never);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders CustomerChat on phone and wires onBack and onSessionChange', async () => {
    const user = userEvent.setup();
    mediaState.isDesktop = false;
    routerState.query = { sessionId: 'sess-1' };

    renderWithProviders(createElement(ChatPage), { locale: 'en' });

    expect(screen.getByTestId('customer-chat')).toBeInTheDocument();
    expect(mockCustomerChatRender).toHaveBeenLastCalledWith(
      expect.objectContaining({
        requestedSessionId: 'sess-1',
        onBack: expect.any(Function),
        onSessionChange: expect.any(Function),
      }),
    );
    expect(mockOpenChatPopup).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole('button', { name: 'change-session-btn' }),
    );
    expect(routerState.replace).toHaveBeenCalledWith(
      '/chat?sessionId=sess-next',
      undefined,
      { shallow: true },
    );

    await user.click(screen.getByRole('button', { name: 'back-btn' }));
    expect(routerState.push).toHaveBeenCalledWith('/');

    vi.mocked(hasInAppHistory).mockReturnValue(true);
    await user.click(screen.getByRole('button', { name: 'back-btn' }));
    expect(routerState.back).toHaveBeenCalledTimes(1);
  });

  it('opens the popup with the query sessionId and replaces to / once for a desktop customer', () => {
    mediaState.isDesktop = true;
    routerState.query = { sessionId: 'sess-42' };

    const { rerender } = renderWithProviders(createElement(ChatPage), {
      locale: 'en',
    });

    expect(mockOpenChatPopup).toHaveBeenCalledTimes(1);
    expect(mockOpenChatPopup).toHaveBeenCalledWith('sess-42');
    expect(routerState.replace).toHaveBeenCalledTimes(1);
    expect(routerState.replace).toHaveBeenCalledWith('/');
    expect(screen.queryByTestId('customer-chat')).toBeNull();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();

    rerender(createElement(ChatPage));
    expect(mockOpenChatPopup).toHaveBeenCalledTimes(1);
    expect(routerState.replace).toHaveBeenCalledTimes(1);
  });

  it('redirects staff to /admin/chat without opening the popup or CustomerChat', () => {
    mediaState.isDesktop = true;
    userState.user = { id: 'admin-1', grade: 'ADMIN', name: 'Admin' };
    routerState.query = { sessionId: 'sess-7' };

    renderWithProviders(createElement(ChatPage), { locale: 'en' });

    expect(routerState.replace).toHaveBeenCalledWith(
      '/admin/chat?session=sess-7',
    );
    expect(mockOpenChatPopup).not.toHaveBeenCalled();
    expect(screen.queryByTestId('customer-chat')).toBeNull();
  });

  it('redirects guests to /user/signin and renders nothing', () => {
    mediaState.isDesktop = false;
    userState.user = null;
    userState.isLoading = false;

    const { container } = renderWithProviders(createElement(ChatPage), {
      locale: 'en',
    });

    expect(routerState.push).toHaveBeenCalledWith('/user/signin');
    expect(mockOpenChatPopup).not.toHaveBeenCalled();
    expect(screen.queryByTestId('customer-chat')).toBeNull();
    expect(container).toBeEmptyDOMElement();
  });

  it('renders only a spinner and nothing chat-like before mount or while user is loading', () => {
    mediaState.isDesktop = false;

    const markup = renderToStaticMarkup(
      createElement(ThemeProvider, { theme }, createElement(ChatPage)),
    );
    expect(markup).toContain('role="progressbar"');
    expect(markup).not.toContain('customer-chat');
    expect(mockCustomerChatRender).not.toHaveBeenCalled();
    expect(mockOpenChatPopup).not.toHaveBeenCalled();

    userState.isLoading = true;
    renderWithProviders(createElement(ChatPage), { locale: 'en' });
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.queryByTestId('customer-chat')).toBeNull();
  });
});
