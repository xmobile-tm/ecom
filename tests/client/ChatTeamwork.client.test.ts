// @vitest-environment jsdom

import { forwardTempId } from '@/lib/forwardedMessage';
import { STAFF_GROUP_SESSION_ID } from '@/lib/staffGroupChat';
import { staffDmSessionId } from '@/lib/staffDirectChat';
import ChatBubble from '@/pages/components/chat/ChatBubble';
import ChatForwardDialog from '@/pages/components/chat/ChatForwardDialog';
import ChatInput from '@/pages/components/chat/ChatInput';
import ChatRatingCard from '@/pages/components/chat/ChatRatingCard';
import CustomerNotes from '@/pages/components/chat/CustomerNotes';
import ChatStaffList from '@/pages/components/chat/ChatStaffList';
import {
  TYPING_SEND_INTERVAL_MS,
  TYPING_SHOW_MS,
  useSendTyping,
  useTypingIn,
} from '@/pages/lib/hooks/useChatTyping';
import { LONG_PRESS_MS } from '@/pages/lib/hooks/useLongPress';
import { usePinnedMessage } from '@/pages/lib/hooks/usePinnedMessage';
import { useMarkChatRead } from '@/pages/lib/hooks/useMarkChatRead';
import { resetStaffMembersCacheForTests } from '@/pages/lib/hooks/useStaffMembers';
import type { ChatMessage } from '@/pages/lib/types';
import {
  act,
  fireEvent,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const h = vi.hoisted(() => {
  const handlers = new Map<string, Set<(data: any) => void>>();
  return {
    handlers,
    send: vi.fn(),
    subscribe: (type: string, handler: (data: any) => void) => {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type)!.add(handler);
      return () => handlers.get(type)!.delete(handler);
    },
    user: { id: 'me', name: 'Me', grade: 'ADMIN' },
    chat: {
      sessions: [] as unknown[],
      onlineUserIds: new Set<string>(),
      messages: [] as unknown[],
    },
    fetchWithCreds: vi.fn(),
    markSessionAsRead: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('@/pages/lib/WebSocketContext', () => ({
  useWebSocketContext: () => ({
    isConnected: true,
    send: h.send,
    subscribe: h.subscribe,
  }),
}));
vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => ({ user: h.user, accessToken: 'tok' }),
}));
vi.mock('@/pages/lib/fetch', () => ({
  useFetchWithCreds: () => h.fetchWithCreds,
}));
vi.mock('@/pages/lib/ChatContext', () => ({ useChatContext: () => h.chat }));
vi.mock('@/pages/lib/NotificationContext', () => ({
  useNotificationContext: () => ({ markSessionAsRead: h.markSessionAsRead }),
}));

const emit = (type: string, data: unknown) =>
  act(() => h.handlers.get(type)?.forEach((handler) => handler(data)));

const people = [
  { id: 'a', name: 'Aman Admin' },
  { id: 'b', name: 'Bahar Admin' },
];

const message = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  type: 'message',
  sessionId: 's1',
  messageId: 'm1',
  senderId: 'cust',
  senderRole: 'FREE',
  content: 'Hello',
  date: '2026-12-25T10:00:00.000Z',
  ...over,
});

const bubble = (props: Record<string, unknown>) =>
  renderWithProviders(
    createElement(ChatBubble, {
      message: message(),
      isMe: false,
      outgoing: false,
      firstInRun: true,
      showSender: false,
      ...props,
    } as never),
  );

beforeEach(() => {
  h.handlers.clear();
  h.send.mockClear();
  h.markSessionAsRead.mockClear();
  h.fetchWithCreds.mockReset();
  h.user = { id: 'me', name: 'Me', grade: 'ADMIN' };
  h.chat = { sessions: [], onlineUserIds: new Set(), messages: [] };
  resetStaffMembersCacheForTests();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('mentions in the composer', () => {
  it('suggests people after @ and inserts the picked one', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn();
    renderWithProviders(
      createElement(ChatInput, { onSendMessage, mentionPeople: people }),
    );
    const field = screen.getByRole('textbox');

    await user.type(field, 'ask @');
    expect(screen.getAllByRole('option')).toHaveLength(2);
    await user.type(field, 'bah');
    expect(screen.getByRole('option').textContent).toBe('Bahar Admin');
    await user.keyboard('{Enter}');

    expect(field).toHaveValue('ask @Bahar Admin ');
    expect(onSendMessage).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.type(field, 'pls{Enter}');
    expect(onSendMessage).toHaveBeenCalledWith('ask @Bahar Admin pls');
  });

  it('keeps text typed right after picking a mention in order', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn();
    renderWithProviders(
      createElement(ChatInput, { onSendMessage, mentionPeople: people }),
    );
    const field = screen.getByRole('textbox');

    await user.type(field, 'ask @bah{Enter}');
    await user.keyboard('p');
    await new Promise((resolve) => {
      requestAnimationFrame(resolve);
    });
    await user.keyboard('ls{Enter}');
    expect(onSendMessage).toHaveBeenCalledWith('ask @Bahar Admin pls');
  });

  it('offers nobody in customer chats or inside an e-mail address', async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(
      createElement(ChatInput, { onSendMessage: vi.fn() }),
    );
    await user.type(screen.getByRole('textbox'), '@a');
    expect(screen.queryByRole('listbox')).toBeNull();
    unmount();

    renderWithProviders(
      createElement(ChatInput, {
        onSendMessage: vi.fn(),
        mentionPeople: people,
      }),
    );
    await user.type(screen.getByRole('textbox'), 'mail@a');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

describe('ChatBubble', () => {
  it('shows "Seen" on my read message, but never on a customer’s own', () => {
    const mine = { isMe: true, outgoing: true };
    const { unmount } = bubble({
      ...mine,
      message: message({ senderRole: 'ADMIN', isRead: true }),
    });
    expect(screen.getByRole('img', { name: 'Seen' })).toBeTruthy();
    unmount();

    const second = bubble({
      ...mine,
      message: message({ senderRole: 'ADMIN', isRead: false }),
    });
    expect(screen.getByRole('img', { name: 'Sent' })).toBeTruthy();
    second.unmount();

    // For customers isRead means "answered"
    bubble({ ...mine, message: message({ isRead: true }) });
    expect(screen.queryByRole('img', { name: 'Seen' })).toBeNull();
  });

  it('highlights mentions and links a forward back to its chat', () => {
    bubble({
      message: message({
        senderRole: 'ADMIN',
        content: 'Hi @Bahar Admin!',
        tempId: forwardTempId('s9', 'x'),
      }),
      mentionPeople: people,
      myId: 'b',
      sourceChatHref: '/admin/chat?session=s9',
    });
    expect(screen.getByText('@Bahar Admin').tagName).toBe('SPAN');
    expect(
      screen.getByRole('link', { name: "Open the customer's chat" }),
    ).toHaveAttribute('href', '/admin/chat?session=s9');
  });

  it('has a menu with the actions this chat allows', async () => {
    const { unmount } = bubble({});
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    unmount();

    const onForward = vi.fn();
    const onPin = vi.fn();
    bubble({ onForward, onPin, isPinned: true });
    const open = () =>
      userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    await open();
    expect(screen.queryByRole('button', { name: 'React with 👍' })).toBeNull();
    await userEvent.click(
      screen.getByRole('menuitem', { name: 'Forward to admin chat' }),
    );
    expect(onForward).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: 'm1' }),
    );
    await open();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Unpin' }));
    expect(onPin).toHaveBeenCalledWith(null);
  });

  it('groups reactions, and tapping toggles mine', async () => {
    const onReact = vi.fn();
    bubble({
      onReact,
      myId: 'me',
      message: message({
        reactions: [
          { userId: 'a', emoji: '👍', name: 'Aman' },
          { userId: 'me', emoji: '👍', name: 'Me' },
          { userId: 'b', emoji: '✅', name: 'Bahar' },
        ],
      }),
    });
    const mine = screen.getByRole('button', { name: '👍 2 Aman Me' });
    expect(mine).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(mine);
    expect(onReact).toHaveBeenLastCalledWith('m1', null);
    await userEvent.click(screen.getByRole('button', { name: '✅ 1 Bahar' }));
    expect(onReact).toHaveBeenLastCalledWith('m1', '✅');

    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'React with ❤️' }),
    );
    expect(onReact).toHaveBeenLastCalledWith('m1', '❤️');
  });

  it('opens the menu on press and hold, not while scrolling', () => {
    vi.useFakeTimers();
    const { container } = bubble({ onReact: vi.fn() });
    const row = container.querySelector('[data-message-id="m1"]')!;
    const at = (clientY: number) => ({
      touches: [{ identifier: 1, clientX: 100, clientY }],
    });
    fireEvent.touchStart(row, at(100));
    fireEvent.touchMove(row, at(140));
    act(() => {
      vi.advanceTimersByTime(LONG_PRESS_MS);
    });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.touchEnd(row, { touches: [] });

    fireEvent.touchStart(row, at(100));
    act(() => {
      vi.advanceTimersByTime(LONG_PRESS_MS);
    });
    expect(screen.getByRole('menu')).toBeTruthy();
  });
});

describe('ChatForwardDialog', () => {
  const open = () => {
    const onForwarded = vi.fn();
    renderWithProviders(
      createElement(ChatForwardDialog, {
        message: message(),
        customerName: 'Leyli',
        onClose: vi.fn(),
        onForwarded,
      }),
    );
    return onForwarded;
  };

  it('sends the comment and closes once the server confirms', async () => {
    const onForwarded = open();
    await userEvent.type(screen.getByRole('textbox'), 'who knows?');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    const sent = h.send.mock.calls[0][0];
    expect(sent).toMatchObject({
      type: 'forward_message',
      messageId: 'm1',
      comment: 'who knows?',
    });
    expect(onForwarded).not.toHaveBeenCalled();
    emit('forward_ack', { tempId: sent.tempId, success: true });
    await waitFor(() => expect(onForwarded).toHaveBeenCalledTimes(1));
  });

  it('stays open with an error when it fails', async () => {
    const onForwarded = open();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    emit('forward_ack', {
      tempId: h.send.mock.calls[0][0].tempId,
      success: false,
    });
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(onForwarded).not.toHaveBeenCalled();
  });
});

describe('typing', () => {
  it('reports at most once per interval', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useSendTyping('s1'));
    result.current();
    result.current();
    expect(h.send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(TYPING_SEND_INTERVAL_MS);
    result.current();
    expect(h.send).toHaveBeenCalledTimes(2);
  });

  it('shows for this chat only and ends on a message or after a while', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useTypingIn('s1'));
    emit('typing', { sessionId: 'other', senderName: 'X' });
    expect(result.current).toBeNull();
    emit('typing', { sessionId: 's1', senderName: 'Aman' });
    expect(result.current?.name).toBe('Aman');
    emit('message', { sessionId: 's1' });
    expect(result.current).toBeNull();
    emit('typing', { sessionId: 's1' });
    act(() => {
      vi.advanceTimersByTime(TYPING_SHOW_MS);
    });
    expect(result.current).toBeNull();
  });
});

describe('seen reports', () => {
  const dm = staffDmSessionId('me', 'a');
  it.each([
    ['customer in their chat', 'FREE', 's1', true],
    ['admin in a customer chat', 'ADMIN', 's1', false],
    ['admin in a one-to-one chat', 'ADMIN', dm, true],
  ])('%s', (_name, grade, sessionId, reports) => {
    vi.useFakeTimers();
    h.user = { id: 'me', name: 'Me', grade };
    h.chat.messages = [message({ sessionId, senderRole: 'ADMIN' })];
    renderHook(() => useMarkChatRead(sessionId));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(h.markSessionAsRead).toHaveBeenCalledWith(sessionId);
    expect(h.send.mock.calls.some(([m]) => m.type === 'messages_seen')).toBe(
      reports,
    );
  });
});

describe('ChatStaffList', () => {
  const dm = staffDmSessionId('me', 'a');
  const renderList = (onSelectSession = vi.fn()) => {
    renderWithProviders(
      createElement(ChatStaffList, {
        locale: 'en',
        unreadBySession: new Map([[dm, 3]]),
        onSelectSession,
      }),
    );
    return onSelectSession;
  };

  it('lists the other admins, newest chat first, and opens chats', async () => {
    const existing = {
      id: dm,
      status: 'ACTIVE',
      messages: [
        { senderId: 'a', content: 'ping', createdAt: '2026-12-25T10:00:00Z' },
      ],
    };
    const created = { id: 'new-dm', status: 'ACTIVE' };
    h.chat.sessions = [existing];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => ({
      json: async () =>
        init?.method === 'POST'
          ? { success: true, data: { session: created } }
          : {
              success: true,
              data: [
                { id: 'b', name: 'Bahar Admin' },
                { id: 'me', name: 'Me' },
                { id: 'a', name: 'Aman Admin' },
              ],
            },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const onSelect = renderList();

    await screen.findByText('Aman Admin');
    const rows = screen.getAllByRole('button');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Aman Admin'),
      expect.stringContaining('Bahar Admin'),
    ]);
    expect(rows[0].textContent).toContain('ping');
    expect(rows[0].textContent).toContain('3');

    await userEvent.click(rows[0]);
    expect(onSelect).toHaveBeenLastCalledWith(existing);
    await userEvent.click(rows[1]);
    await waitFor(() => expect(onSelect).toHaveBeenLastCalledWith(created));
    expect(fetchMock.mock.lastCall?.[1]?.body).toBe(
      JSON.stringify({ peerId: 'b' }),
    );
  });
});

describe('usePinnedMessage', () => {
  const pinned = { messageId: 'p1', content: 'Rate is 19.5' };
  it('follows the group’s history and live changes, only in the group', () => {
    const { result, rerender } = renderHook(({ id }) => usePinnedMessage(id), {
      initialProps: { id: STAFF_GROUP_SESSION_ID },
    });
    emit('history', { sessionId: STAFF_GROUP_SESSION_ID, pinned });
    expect(result.current.pinned).toEqual(pinned);
    // An older page of history says nothing about the pin
    emit('history', { sessionId: STAFF_GROUP_SESSION_ID });
    expect(result.current.pinned).toEqual(pinned);
    emit('pinned_message', { sessionId: STAFF_GROUP_SESSION_ID, pinned: null });
    expect(result.current.pinned).toBeNull();
    result.current.pin('m5');
    expect(h.send).toHaveBeenCalledWith({
      type: 'pin_message',
      messageId: 'm5',
    });

    emit('pinned_message', { sessionId: STAFF_GROUP_SESSION_ID, pinned });
    rerender({ id: 's1' });
    expect(result.current.pinned).toBeNull();
  });
});

describe('ChatRatingCard', () => {
  it('stays hidden when there is nothing to rate', async () => {
    h.fetchWithCreds.mockResolvedValue({
      success: true,
      data: { sessionId: null },
    });
    renderWithProviders(createElement(ChatRatingCard));
    await waitFor(() => expect(h.fetchWithCreds).toHaveBeenCalled());
    expect(screen.queryByText('How was our support?')).toBeNull();
  });

  it('saves the tap at once and the comment after', async () => {
    h.fetchWithCreds.mockResolvedValue({
      success: true,
      data: { sessionId: 's1' },
    });
    renderWithProviders(createElement(ChatRatingCard));
    await userEvent.click(await screen.findByRole('button', { name: 'Good' }));
    expect(h.fetchWithCreds).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: 'POST',
        body: { sessionId: 's1', good: true },
      }),
    );
    await userEvent.type(await screen.findByRole('textbox'), 'fast');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(h.fetchWithCreds).toHaveBeenLastCalledWith(
      expect.objectContaining({
        body: { sessionId: 's1', good: true, comment: 'fast' },
      }),
    );
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(screen.getByText('Thank you for your feedback!')).toBeTruthy();
  });

  it('asks again when saving failed', async () => {
    h.fetchWithCreds.mockResolvedValueOnce({
      success: true,
      data: { sessionId: 's1' },
    });
    h.fetchWithCreds.mockRejectedValueOnce(new Error('offline'));
    renderWithProviders(createElement(ChatRatingCard));
    await userEvent.click(await screen.findByRole('button', { name: 'Bad' }));
    expect(await screen.findByText('How was our support?')).toBeTruthy();
  });
});

describe('CustomerNotes', () => {
  const note = (id: string, authorId: string) => ({
    id,
    content: `note ${id}`,
    createdAt: '2026-12-25T10:00:00Z',
    authorId,
    authorName: 'Aman',
  });

  it('lists, adds and deletes; admins delete only their own', async () => {
    h.fetchWithCreds.mockImplementation(async ({ method }) => {
      if (method === 'GET')
        return { success: true, data: [note('1', 'other'), note('2', 'me')] };
      if (method === 'POST') return { success: true, data: note('3', 'me') };
      return { success: true };
    });
    renderWithProviders(createElement(CustomerNotes, { customerId: 'c1' }));
    await screen.findByText('note 1');
    expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(1);

    await userEvent.type(screen.getByRole('textbox'), 'calls at night');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('note 3');
    expect(screen.getByRole('textbox')).toHaveValue('');

    await userEvent.click(screen.getAllByRole('button', { name: 'Delete' })[1]);
    await waitFor(() => expect(screen.queryByText('note 2')).toBeNull());
  });

  it('keeps the draft when saving fails', async () => {
    h.fetchWithCreds.mockImplementation(async ({ method }) =>
      method === 'GET' ? { success: true, data: [] } : { success: false },
    );
    renderWithProviders(createElement(CustomerNotes, { customerId: 'c1' }));
    await userEvent.type(screen.getByRole('textbox'), 'keep me');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('textbox')).toHaveValue('keep me');
  });
});
