// @vitest-environment jsdom

import AdminChatPage, { getServerSideProps } from '@/pages/admin/chat.page';
import { hasInAppHistory } from '@/pages/lib/inAppHistory';
import { theme } from '@/pages/lib/utils';
import { ThemeProvider } from '@mui/material/styles';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AbstractIntlMessages } from 'next-intl';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import enMessages from '@/i18n/en.json';
import { renderWithProviders } from './helpers/renderWithProviders';

const routerState = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  back: vi.fn(),
}));
const mediaState = vi.hoisted(() => ({
  isMdUp: true,
}));
const userState = vi.hoisted(() => ({
  user: { id: 'admin-1', grade: 'ADMIN', name: 'Admin' } as {
    id: string;
    grade: string;
    name: string;
  } | null,
  isLoading: false,
}));
const mockAdminLayoutRender = vi.hoisted(() => vi.fn());
const mockAdminChatPanelRender = vi.hoisted(() => vi.fn());

vi.mock('next/router', () => ({
  useRouter: () => ({
    pathname: '/admin/chat',
    isReady: true,
    query: {},
    locale: 'en',
    replace: routerState.replace,
    push: routerState.push,
    back: routerState.back,
  }),
}));
vi.mock('@/pages/components/admin/adminServerSideProps', () => ({
  adminServerSideProps: () => vi.fn(),
}));
vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => userState,
}));
vi.mock('@/pages/lib/useVisualViewport', () => ({
  useVisualViewport: (): null => null,
}));
vi.mock('@/pages/lib/inAppHistory', () => ({
  hasInAppHistory: vi.fn(() => false),
}));
vi.mock('@/pages/components/admin/AdminLayout', () => ({
  default: (props: { titleKey: string; children?: ReactNode }) => {
    mockAdminLayoutRender(props);
    return createElement(
      'div',
      { 'data-testid': 'admin-layout', 'data-title-key': props.titleKey },
      props.children,
    );
  },
}));
vi.mock('@/pages/components/admin/AdminChatPanel', () => ({
  default: (props: { fullScreen?: boolean; onExit?: () => void }) => {
    mockAdminChatPanelRender(props);
    return createElement(
      'div',
      {
        'data-testid': 'admin-chat-panel',
        'data-fullscreen': String(Boolean(props.fullScreen)),
      },
      props.onExit
        ? createElement(
            'button',
            { type: 'button', onClick: props.onExit },
            'exit-btn',
          )
        : null,
    );
  },
}));
vi.mock('@mui/material', async (orig) => ({
  ...(await orig<typeof import('@mui/material')>()),
  useMediaQuery: () => mediaState.isMdUp,
}));

describe('AdminChatPage', () => {
  beforeEach(() => {
    routerState.replace.mockClear();
    routerState.push.mockClear();
    routerState.back.mockClear();
    mediaState.isMdUp = true;
    userState.user = { id: 'admin-1', grade: 'ADMIN', name: 'Admin' };
    userState.isLoading = false;
    mockAdminLayoutRender.mockClear();
    mockAdminChatPanelRender.mockClear();
    vi.mocked(hasInAppHistory).mockReturnValue(false);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('exports getServerSideProps', () => {
    expect(typeof getServerSideProps).toBe('function');
  });

  it('renders only a spinner before mount without AdminLayout or AdminChatPanel', () => {
    mediaState.isMdUp = false;
    const markup = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(NextIntlClientProvider, {
          locale: 'en',
          messages: enMessages as AbstractIntlMessages,
          children: createElement(AdminChatPage),
        } as ComponentProps<typeof NextIntlClientProvider>),
      ),
    );

    expect(markup).toContain('role="progressbar"');
    expect(markup).not.toContain('admin-layout');
    expect(markup).not.toContain('admin-chat-panel');
    expect(mockAdminLayoutRender).not.toHaveBeenCalled();
    expect(mockAdminChatPanelRender).not.toHaveBeenCalled();
  });

  it('renders AdminLayout with AdminChatPanel on desktop (md up)', () => {
    mediaState.isMdUp = true;

    renderWithProviders(createElement(AdminChatPage), { locale: 'en' });

    expect(screen.getByTestId('admin-layout')).toHaveAttribute(
      'data-title-key',
      'adminNavChat',
    );
    expect(screen.getByTestId('admin-chat-panel')).toHaveAttribute(
      'data-fullscreen',
      'false',
    );
    expect(mockAdminChatPanelRender).toHaveBeenLastCalledWith({});
    expect(routerState.replace).not.toHaveBeenCalled();
  });

  it('renders fullScreen AdminChatPanel without AdminLayout on phone and wires onExit both ways', async () => {
    const user = userEvent.setup();
    mediaState.isMdUp = false;

    renderWithProviders(createElement(AdminChatPage), { locale: 'en' });

    expect(screen.queryByTestId('admin-layout')).toBeNull();
    expect(screen.getByTestId('admin-chat-panel')).toHaveAttribute(
      'data-fullscreen',
      'true',
    );
    expect(mockAdminChatPanelRender).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fullScreen: true,
        onExit: expect.any(Function),
      }),
    );

    await user.click(screen.getByRole('button', { name: 'exit-btn' }));
    expect(routerState.push).toHaveBeenCalledWith('/');
    expect(routerState.back).not.toHaveBeenCalled();

    vi.mocked(hasInAppHistory).mockReturnValue(true);
    await user.click(screen.getByRole('button', { name: 'exit-btn' }));
    expect(routerState.back).toHaveBeenCalledTimes(1);
  });

  it('redirects non-staff users to / on phones once loaded', () => {
    mediaState.isMdUp = false;
    userState.user = { id: 'cust-1', grade: 'FREE', name: 'Customer' };
    userState.isLoading = true;

    const { rerender } = renderWithProviders(createElement(AdminChatPage), {
      locale: 'en',
    });
    expect(routerState.replace).not.toHaveBeenCalled();

    userState.isLoading = false;
    rerender(createElement(AdminChatPage));
    expect(routerState.replace).toHaveBeenCalledWith('/');
  });

  it('does not run its own non-staff redirect on desktop where AdminLayout owns it', () => {
    mediaState.isMdUp = true;
    userState.user = { id: 'cust-1', grade: 'FREE', name: 'Customer' };
    userState.isLoading = false;

    renderWithProviders(createElement(AdminChatPage), { locale: 'en' });

    expect(screen.getByTestId('admin-layout')).toBeInTheDocument();
    expect(routerState.replace).not.toHaveBeenCalled();
  });
});
