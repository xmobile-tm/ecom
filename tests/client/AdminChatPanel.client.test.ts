// @vitest-environment jsdom

import AdminChatPanel from '@/pages/components/admin/AdminChatPanel';
import { useChatContext } from '@/pages/lib/ChatContext';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const routerState = vi.hoisted(() => ({
  query: {} as Record<string, string>,
}));
const mediaState = vi.hoisted(() => ({
  isMdUp: true,
}));

vi.mock('next/router', () => ({
  useRouter: () => ({
    isReady: true,
    query: routerState.query,
    locale: 'en',
    replace: vi.fn(),
    push: vi.fn(),
  }),
}));
vi.mock('@/pages/lib/ChatContext', () => ({ useChatContext: vi.fn() }));
vi.mock('@/pages/lib/NotificationContext', () => ({
  useNotificationContext: () => ({
    markSessionAsRead: vi.fn().mockResolvedValue(undefined),
  }),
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
vi.mock('@/pages/components/chat/ChatSessionList', () => ({
  default: () => createElement('div', null, 'LIST'),
}));
vi.mock('@/pages/components/chat/ChatWindow', () => ({
  default: () => createElement('div', null, 'WINDOW'),
}));
vi.mock('@mui/material', async (orig) => ({
  ...(await orig<typeof import('@mui/material')>()),
  useMediaQuery: () => mediaState.isMdUp,
}));

const joinSession = vi.fn().mockResolvedValue(true);
const ctx = (over: Record<string, unknown> = {}) =>
  vi.mocked(useChatContext).mockReturnValue({
    isConnected: true,
    currentSession: undefined,
    setCurrentSession: vi.fn(),
    endSession: vi.fn(),
    loadSessions: vi.fn(),
    loadMessages: vi.fn(),
    joinSession,
    sessions: [{ id: 's1' }],
    messages: [],
    ...over,
  } as never);

describe('AdminChatPanel', () => {
  beforeEach(() => {
    joinSession.mockClear();
    routerState.query = {};
    mediaState.isMdUp = true;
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
});
