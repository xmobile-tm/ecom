// @vitest-environment jsdom

import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockUseUserContext = vi.fn();
vi.mock('@/pages/lib/UserContext', () => ({
  useUserContext: () => mockUseUserContext(),
}));

const wsState = { isConnected: true };
const mockSend = vi.fn();
const handlers = new Map<string, Set<(data: unknown) => void>>();
const mockSubscribe = (type: string, handler: (data: unknown) => void) => {
  if (!handlers.has(type)) handlers.set(type, new Set());
  handlers.get(type)!.add(handler);
  return () => {
    handlers.get(type)?.delete(handler);
  };
};
vi.mock('@/pages/lib/WebSocketContext', () => ({
  useWebSocketContext: () => ({
    isConnected: wsState.isConnected,
    send: mockSend,
    subscribe: mockSubscribe,
  }),
}));

// eslint-disable-next-line import/first
import { orderUpdateTempId } from '@/lib/orderUpdateMessage';
// eslint-disable-next-line import/first
import { isChatUnanswered } from '@/pages/lib/adminBadges';
// eslint-disable-next-line import/first
import {
  CHAT_CACHE_SESSIONS,
  CHAT_HISTORY_MAX_TRIES,
  CHAT_HISTORY_TIMEOUT_MS,
  CHAT_LOAD_OLDER_TIMEOUT_MS,
  CHAT_SEND_TIMEOUT_MS,
  ChatContextProvider,
  useChatContext,
} from '@/pages/lib/ChatContext';
// eslint-disable-next-line import/first
import { getChatDraft, setChatDraft } from '@/pages/lib/chatDrafts';
// eslint-disable-next-line import/first
import { CHAT_MESSAGES_PAGE_SIZE } from '@/pages/lib/constants';

const emit = (type: string, data: unknown) => {
  act(() => {
    handlers.get(type)?.forEach((h) => h(data));
  });
};

const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(ChatContextProvider, null, children);

const session = (id: string, status = 'ACTIVE') =>
  ({ id, status, users: [] }) as never;

const respondWith = (data: unknown) =>
  vi.fn().mockResolvedValue({ json: async () => ({ success: true, data }) });

describe('ChatContextProvider', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    wsState.isConnected = true;
    handlers.clear();
    mockUseUserContext.mockReturnValue({
      user: { id: 'user-a', grade: 'FREE' },
      accessToken: 'token-a',
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('joins a session loaded moments earlier, before a re-render', async () => {
    vi.stubGlobal('fetch', respondWith([session('s1')]));
    const { result } = renderHook(() => useChatContext(), { wrapper });

    let joined = false;
    await act(async () => {
      const { loadSessions, joinSession } = result.current;
      await loadSessions();
      joined = await joinSession('s1');
    });

    expect(joined).toBe(true);
    expect(result.current.currentSession?.id).toBe('s1');
  });

  it('fetches sessions when joining one it has not loaded yet', async () => {
    vi.stubGlobal('fetch', respondWith([session('s1')]));
    const { result } = renderHook(() => useChatContext(), { wrapper });

    let joined = false;
    await act(async () => {
      joined = await result.current.joinSession('s1');
    });

    expect(joined).toBe(true);
    expect(mockSend).toHaveBeenCalledWith({
      type: 'get_messages',
      sessionId: 's1',
      cursorId: undefined,
    });
  });

  it('reports a session that does not exist', async () => {
    vi.stubGlobal('fetch', respondWith([session('s1')]));
    const { result } = renderHook(() => useChatContext(), { wrapper });

    let joined = true;
    await act(async () => {
      joined = await result.current.joinSession('missing');
    });

    expect(joined).toBe(false);
  });

  it('starts a new session without the previous session messages', async () => {
    vi.stubGlobal('fetch', respondWith(session('s2')));
    const { result } = renderHook(() => useChatContext(), { wrapper });

    act(() => {
      result.current.setCurrentSession(session('s1', 'CLOSED'));
      result.current.setMessages([
        { type: 'message', messageId: 'old', content: 'old' } as never,
      ]);
    });
    await act(async () => {
      await result.current.createSession();
    });

    expect(result.current.currentSession?.id).toBe('s2');
    expect(result.current.messages).toEqual([]);
  });

  it('adds a created session to the session list', async () => {
    vi.stubGlobal('fetch', respondWith(session('s2')));
    const { result } = renderHook(() => useChatContext(), { wrapper });

    act(() => {
      result.current.setSessions([session('s1', 'CLOSED'), session('s2')]);
    });
    await act(async () => {
      await result.current.createSession();
    });

    expect(result.current.sessions[0].id).toBe('s2');
    expect(result.current.sessions.map((s) => s.id)).toEqual(['s2', 's1']);
  });

  const reconnect = async (rerender: () => void, whileOffline?: () => void) => {
    wsState.isConnected = false;
    rerender();
    whileOffline?.();
    mockSend.mockClear();
    wsState.isConnected = true;
    await act(async () => {
      rerender();
    });
  };

  it('refetches the open session after the socket reconnects', async () => {
    vi.stubGlobal('fetch', respondWith([session('s1')]));
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });

    await reconnect(rerender);

    expect(mockSend).toHaveBeenCalledWith({
      type: 'get_messages',
      sessionId: 's1',
    });
  });

  it('marks the open session closed if it was closed while offline', async () => {
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });
    act(() => {
      result.current.setCurrentSession(session('s1'));
      result.current.setMessages([
        { type: 'message', messageId: 'm1', content: 'hi' } as never,
      ]);
    });

    await reconnect(rerender, () => {
      vi.stubGlobal('fetch', respondWith([]));
    });

    expect(result.current.currentSession?.status).toBe('CLOSED');
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0].messageId).toBe('m1');
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('keeps the open session and still refetches it when the resync request fails', async () => {
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });

    await reconnect(rerender, () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    });

    expect(result.current.currentSession?.status).toBe('ACTIVE');
    expect(mockSend).toHaveBeenCalledWith({
      type: 'get_messages',
      sessionId: 's1',
    });
  });

  it('still reloads a closed session for an admin', async () => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin', grade: 'ADMIN' },
      accessToken: 'token-admin',
    });
    vi.stubGlobal('fetch', respondWith([session('s1', 'CLOSED')]));
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });

    await reconnect(rerender);

    expect(result.current.currentSession?.status).toBe('CLOSED');
    expect(mockSend).toHaveBeenCalledWith({
      type: 'get_messages',
      sessionId: 's1',
    });
  });

  it('does not refetch on the first connection', () => {
    vi.stubGlobal('fetch', respondWith([]));
    wsState.isConnected = false;
    const { rerender } = renderHook(() => useChatContext(), { wrapper });

    wsState.isConnected = true;
    rerender();

    expect(mockSend).not.toHaveBeenCalled();
  });

  it('inserts the message immediately as sending', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });

    act(() => {
      result.current.sendMessage('hi');
    });

    expect(result.current.messages).toHaveLength(1);
    const msg = result.current.messages[0];
    expect(msg).toMatchObject({
      type: 'message',
      sessionId: 's1',
      senderId: 'user-a',
      senderRole: 'FREE',
      content: 'hi',
      status: 'sending',
    });
    expect(msg.tempId).toBeTruthy();
    expect(msg.date).toBe(msg.timestamp);
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'message',
        tempId: msg.tempId,
        sessionId: 's1',
        senderId: 'user-a',
        senderRole: 'FREE',
        content: 'hi',
      }),
    );
  });

  it('marks it sent on ack and ignores the echoed broadcast', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });
    act(() => {
      result.current.sendMessage('hi');
    });

    const { tempId } = result.current.messages[0];
    const serverDate = '2026-12-22T10:00:00.000Z';

    emit('ack', {
      type: 'ack',
      success: true,
      tempId,
      messageId: 'm1',
      date: serverDate,
    });
    emit('message', {
      type: 'message',
      messageId: 'm1',
      sessionId: 's1',
      senderId: 'user-a',
      senderRole: 'FREE',
      content: 'hi',
      date: serverDate,
    });

    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toMatchObject({
      messageId: 'm1',
      status: 'sent',
      date: serverDate,
    });
  });

  it('marks only that message failed on a rejected ack', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });
    act(() => {
      result.current.sendMessage('first');
      result.current.sendMessage('second');
    });

    const [first, second] = result.current.messages;
    emit('ack', {
      type: 'ack',
      success: false,
      tempId: first.tempId,
      error: 'invalid_sender',
    });

    expect(result.current.messages).toHaveLength(2);
    expect(result.current.messages[0]).toMatchObject({
      tempId: first.tempId,
      status: 'error',
    });
    expect(result.current.messages[1]).toMatchObject({
      tempId: second.tempId,
      status: 'sending',
    });
  });

  it('closed_session ack fails the message and closes the session', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });
    act(() => {
      result.current.sendMessage('hi');
    });

    const { tempId } = result.current.messages[0];
    emit('ack', {
      type: 'ack',
      success: false,
      tempId,
      error: 'closed_session',
    });

    expect(result.current.currentSession?.status).toBe('CLOSED');
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toMatchObject({
      tempId,
      status: 'error',
    });
  });

  it('fails a message with no ack after 15s', () => {
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useChatContext(), { wrapper });
      act(() => {
        result.current.setCurrentSession(session('s1'));
      });
      act(() => {
        result.current.sendMessage('hi');
      });

      expect(result.current.messages[0].status).toBe('sending');

      act(() => {
        vi.advanceTimersByTime(CHAT_SEND_TIMEOUT_MS - 1);
      });
      expect(result.current.messages[0].status).toBe('sending');

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(result.current.messages[0].status).toBe('error');
    } finally {
      vi.useRealTimers();
    }
  });

  it('queues while offline and resends with the same tempId on reconnect', async () => {
    vi.stubGlobal('fetch', respondWith([session('s1')]));
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });

    wsState.isConnected = false;
    rerender();
    mockSend.mockClear();

    act(() => {
      result.current.sendMessage('a');
      result.current.sendMessage('b');
    });

    expect(
      mockSend.mock.calls.filter(([p]) => p.type === 'message'),
    ).toHaveLength(0);
    expect(result.current.messages).toHaveLength(2);
    const [msgA, msgB] = result.current.messages;
    expect(msgA).toMatchObject({ content: 'a', status: 'sending' });
    expect(msgB).toMatchObject({ content: 'b', status: 'sending' });

    wsState.isConnected = true;
    await act(async () => {
      rerender();
    });

    const resent = mockSend.mock.calls
      .map(([p]) => p)
      .filter((p) => p.type === 'message');
    expect(resent).toHaveLength(2);
    expect(resent[0]).toMatchObject({ content: 'a', tempId: msgA.tempId });
    expect(resent[1]).toMatchObject({ content: 'b', tempId: msgB.tempId });
    expect(result.current.messages.map((m) => m.content)).toEqual(['a', 'b']);
  });

  it('collapses a history row with the same tempId into the optimistic message', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });
    act(() => {
      result.current.sendMessage('hi');
    });

    const { tempId } = result.current.messages[0];
    emit('history', {
      type: 'history',
      sessionId: 's1',
      messages: [
        {
          id: 'm1',
          tempId,
          sessionId: 's1',
          senderId: 'user-a',
          senderRole: 'FREE',
          content: 'hi',
          createdAt: '2026-12-22T10:00:00.000Z',
        },
      ],
    });

    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toMatchObject({
      messageId: 'm1',
      status: 'sent',
    });
  });

  it('collapses history row and resend ack when an ack is lost on disconnect', async () => {
    vi.stubGlobal('fetch', respondWith([session('s1')]));
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });
    act(() => {
      result.current.sendMessage('hi');
    });

    const { tempId } = result.current.messages[0];
    await reconnect(rerender);

    emit('history', {
      type: 'history',
      sessionId: 's1',
      messages: [
        {
          id: 'm1',
          tempId,
          sessionId: 's1',
          senderId: 'user-a',
          senderRole: 'FREE',
          content: 'hi',
          createdAt: '2026-12-22T10:00:00.000Z',
        },
      ],
    });

    emit('ack', {
      type: 'ack',
      success: true,
      tempId,
      messageId: 'm1',
      date: '2026-12-22T10:00:00.000Z',
    });

    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toMatchObject({
      messageId: 'm1',
      status: 'sent',
    });
  });

  it('retryMessage resends a failed message with its tempId', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });
    act(() => {
      result.current.sendMessage('hi');
    });

    const { tempId } = result.current.messages[0];
    emit('ack', {
      type: 'ack',
      success: false,
      tempId,
      error: 'invalid_sender',
    });
    expect(result.current.messages[0].status).toBe('error');

    mockSend.mockClear();
    act(() => {
      result.current.retryMessage(tempId!);
    });

    expect(result.current.messages[0].status).toBe('sending');
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'message',
        tempId,
        content: 'hi',
        sessionId: 's1',
      }),
    );
  });

  it('keeps the transcript when the session is closed', () => {
    vi.stubGlobal('fetch', respondWith([session('s1', 'CLOSED')]));
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
      result.current.setMessages([
        {
          type: 'message',
          messageId: 'm1',
          sessionId: 's1',
          senderId: 'user-a',
          senderRole: 'FREE',
          content: 'keep me',
          status: 'sent',
        } as never,
      ]);
    });

    emit('session_update', {
      type: 'session_update',
      sessionId: 's1',
      status: 'CLOSED',
    });

    expect(result.current.currentSession?.status).toBe('CLOSED');
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0].content).toBe('keep me');
  });

  it('sets hasOlder from page size', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });

    const page = Array.from({ length: CHAT_MESSAGES_PAGE_SIZE }, (_, i) => ({
      id: `m${i}`,
      sessionId: 's1',
      senderId: 'user-a',
      senderRole: 'FREE',
      content: `msg ${i}`,
      createdAt: new Date(Date.UTC(2026, 11, 22, 10, 0, i)).toISOString(),
    }));

    emit('history', {
      type: 'history',
      sessionId: 's1',
      messages: page,
    });

    expect(result.current.hasOlder).toBe(true);
    expect(result.current.isLoadingOlder).toBe(false);

    mockSend.mockClear();
    act(() => {
      result.current.loadOlder();
    });

    expect(result.current.isLoadingOlder).toBe(true);
    expect(mockSend).toHaveBeenCalledWith({
      type: 'get_messages',
      sessionId: 's1',
      cursorId: 'm0',
    });

    const olderPage = Array.from({ length: 3 }, (_, i) => ({
      id: `older-${i}`,
      sessionId: 's1',
      senderId: 'user-a',
      senderRole: 'FREE',
      content: `older ${i}`,
      createdAt: new Date(Date.UTC(2026, 11, 22, 9, 0, i)).toISOString(),
    }));

    emit('history', {
      type: 'history',
      sessionId: 's1',
      messages: olderPage,
    });

    expect(result.current.hasOlder).toBe(false);
    expect(result.current.isLoadingOlder).toBe(false);
    expect(result.current.messages).toHaveLength(CHAT_MESSAGES_PAGE_SIZE + 3);
  });

  const sampleReply = {
    messageId: 'orig-1',
    senderId: 'admin-1',
    senderRole: 'ADMIN' as const,
    content: 'earlier message',
  };

  const sampleOrder = {
    id: 'ord-1',
    orderNumber: 'XM-1001',
    status: 'PENDING' as const,
    totalPrice: '150.00',
    createdAt: '2026-12-20T10:00:00.000Z',
    productNames: ['Phone'],
  };

  it('sends replyToId and orderId in the payload and attaches refs to the optimistic message', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });

    act(() => {
      result.current.sendMessage('about this', {
        replyTo: sampleReply,
        order: sampleOrder,
      });
    });

    expect(result.current.messages).toHaveLength(1);
    const msg = result.current.messages[0];
    expect(msg).toMatchObject({
      content: 'about this',
      status: 'sending',
      replyTo: sampleReply,
      replyToId: 'orig-1',
      order: sampleOrder,
      orderId: 'ord-1',
    });

    const payload = mockSend.mock.calls[0][0];
    expect(payload).toMatchObject({
      type: 'message',
      tempId: msg.tempId,
      content: 'about this',
      sessionId: 's1',
      replyToId: 'orig-1',
      orderId: 'ord-1',
    });
    expect('replyTo' in payload).toBe(false);
    expect('order' in payload).toBe(false);
  });

  it('omits replyToId and orderId from the wire payload on a plain send', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });

    act(() => {
      result.current.sendMessage('plain');
      result.current.sendMessage('plain-nulls', {
        replyTo: null,
        order: null,
        product: null,
      });
    });

    expect(mockSend).toHaveBeenCalledTimes(2);
    const [firstPayload] = mockSend.mock.calls[0];
    const [secondPayload] = mockSend.mock.calls[1];
    expect('replyToId' in firstPayload).toBe(false);
    expect('orderId' in firstPayload).toBe(false);
    expect('productId' in firstPayload).toBe(false);
    expect('replyToId' in secondPayload).toBe(false);
    expect('orderId' in secondPayload).toBe(false);
    expect('productId' in secondPayload).toBe(false);
  });

  it('retryMessage preserves replyToId and orderId on resend', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });

    act(() => {
      result.current.sendMessage('with refs', {
        replyTo: sampleReply,
        order: sampleOrder,
      });
    });

    const { tempId } = result.current.messages[0];
    emit('ack', {
      type: 'ack',
      success: false,
      tempId,
      error: 'invalid_order',
    });
    expect(result.current.messages[0].status).toBe('error');
    expect(result.current.currentSession?.status).toBe('ACTIVE');

    mockSend.mockClear();
    act(() => {
      result.current.retryMessage(tempId!);
    });

    expect(result.current.messages[0].status).toBe('sending');
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'message',
        tempId,
        content: 'with refs',
        sessionId: 's1',
        replyToId: 'orig-1',
        orderId: 'ord-1',
      }),
    );
  });

  it('reconnect resend preserves replyToId and orderId', async () => {
    vi.stubGlobal('fetch', respondWith([session('s1')]));
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });

    wsState.isConnected = false;
    rerender();
    mockSend.mockClear();

    act(() => {
      result.current.sendMessage('offline refs', {
        replyTo: sampleReply,
        order: sampleOrder,
      });
    });

    const { tempId } = result.current.messages[0];

    wsState.isConnected = true;
    await act(async () => {
      rerender();
    });

    const resent = mockSend.mock.calls
      .map(([p]) => p)
      .filter((p) => p.type === 'message');
    expect(resent).toHaveLength(1);
    expect(resent[0]).toMatchObject({
      type: 'message',
      tempId,
      content: 'offline refs',
      replyToId: 'orig-1',
      orderId: 'ord-1',
    });
  });

  it('ack with replyTo: null clears the quote on the optimistic message', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });
    act(() => {
      result.current.sendMessage('quoted', {
        replyTo: sampleReply,
        order: sampleOrder,
      });
    });

    const { tempId } = result.current.messages[0];
    emit('ack', {
      type: 'ack',
      success: true,
      tempId,
      messageId: 'm1',
      date: '2026-12-22T10:00:00.000Z',
      replyTo: null,
      replyToId: null,
    });

    expect(result.current.messages[0]).toMatchObject({
      messageId: 'm1',
      status: 'sent',
      replyTo: null,
      replyToId: null,
      order: sampleOrder,
      orderId: 'ord-1',
    });
  });

  it('ack without ref keys keeps the optimistic refs', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });
    act(() => {
      result.current.sendMessage('quoted', {
        replyTo: sampleReply,
        order: sampleOrder,
      });
    });

    const { tempId } = result.current.messages[0];
    emit('ack', {
      type: 'ack',
      success: true,
      tempId,
      messageId: 'm1',
      date: '2026-12-22T10:00:00.000Z',
    });

    expect(result.current.messages[0]).toMatchObject({
      messageId: 'm1',
      status: 'sent',
      replyTo: sampleReply,
      replyToId: 'orig-1',
      order: sampleOrder,
      orderId: 'ord-1',
    });
  });

  it('ack with replyTo: null clears the quote when deduplicating by messageId', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });
    act(() => {
      result.current.sendMessage('quoted', { replyTo: sampleReply });
    });

    const { tempId } = result.current.messages[0];
    emit('message', {
      type: 'message',
      messageId: 'm1',
      sessionId: 's1',
      senderId: 'user-a',
      senderRole: 'FREE',
      content: 'quoted',
      date: '2026-12-22T10:00:00.000Z',
      replyTo: sampleReply,
      replyToId: 'orig-1',
    });

    emit('ack', {
      type: 'ack',
      success: true,
      tempId,
      messageId: 'm1',
      date: '2026-12-22T10:00:00.000Z',
      replyTo: null,
      replyToId: null,
    });

    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toMatchObject({
      messageId: 'm1',
      status: 'sent',
      replyTo: null,
      replyToId: null,
    });
  });

  const sampleProduct = {
    id: 'prod-1',
    slug: 'phone-x',
    name: '{"en":"Phone X"}',
    imgUrl: '/media/phone-x.jpg',
    price: 999,
    outOfStock: false,
  };

  it('sends productId in the payload and attaches product ref to the optimistic message', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });

    act(() => {
      result.current.sendMessage('is this in stock?', {
        replyTo: sampleReply,
        product: sampleProduct,
      });
    });

    expect(result.current.messages).toHaveLength(1);
    const msg = result.current.messages[0];
    expect(msg).toMatchObject({
      content: 'is this in stock?',
      status: 'sending',
      replyTo: sampleReply,
      replyToId: 'orig-1',
      product: sampleProduct,
      productId: 'prod-1',
    });

    const payload = mockSend.mock.calls[0][0];
    expect(payload).toMatchObject({
      type: 'message',
      tempId: msg.tempId,
      content: 'is this in stock?',
      sessionId: 's1',
      replyToId: 'orig-1',
      productId: 'prod-1',
    });
    expect('product' in payload).toBe(false);
    expect('orderId' in payload).toBe(false);
  });

  it('retryMessage preserves productId on resend', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });

    act(() => {
      result.current.sendMessage('with product', {
        product: sampleProduct,
      });
    });

    const { tempId } = result.current.messages[0];
    emit('ack', {
      type: 'ack',
      success: false,
      tempId,
      error: 'invalid_refs',
    });
    expect(result.current.messages[0].status).toBe('error');

    mockSend.mockClear();
    act(() => {
      result.current.retryMessage(tempId!);
    });

    expect(result.current.messages[0].status).toBe('sending');
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'message',
        tempId,
        content: 'with product',
        sessionId: 's1',
        productId: 'prod-1',
      }),
    );
  });

  it('reconnect resend preserves productId', async () => {
    vi.stubGlobal('fetch', respondWith([session('s1')]));
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });

    wsState.isConnected = false;
    rerender();
    mockSend.mockClear();

    act(() => {
      result.current.sendMessage('offline product', {
        product: sampleProduct,
      });
    });

    const { tempId } = result.current.messages[0];

    wsState.isConnected = true;
    await act(async () => {
      rerender();
    });

    const resent = mockSend.mock.calls
      .map(([p]) => p)
      .filter((p) => p.type === 'message');
    expect(resent).toHaveLength(1);
    expect(resent[0]).toMatchObject({
      type: 'message',
      tempId,
      content: 'offline product',
      productId: 'prod-1',
    });
  });

  it('ack with product: null clears the product card on the optimistic message', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });
    act(() => {
      result.current.sendMessage('about product', {
        replyTo: sampleReply,
        product: sampleProduct,
      });
    });

    const { tempId } = result.current.messages[0];
    emit('ack', {
      type: 'ack',
      success: true,
      tempId,
      messageId: 'm1',
      date: '2026-12-22T10:00:00.000Z',
      product: null,
      productId: null,
    });

    expect(result.current.messages[0]).toMatchObject({
      messageId: 'm1',
      status: 'sent',
      product: null,
      productId: null,
      replyTo: sampleReply,
      replyToId: 'orig-1',
    });
  });

  it('ack without product key keeps the optimistic product ref', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });
    act(() => {
      result.current.sendMessage('about product', {
        product: sampleProduct,
      });
    });

    const { tempId } = result.current.messages[0];
    emit('ack', {
      type: 'ack',
      success: true,
      tempId,
      messageId: 'm1',
      date: '2026-12-22T10:00:00.000Z',
    });

    expect(result.current.messages[0]).toMatchObject({
      messageId: 'm1',
      status: 'sent',
      product: sampleProduct,
      productId: 'prod-1',
    });
  });

  it('ack with product: null clears the product card when deduplicating by messageId', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setCurrentSession(session('s1'));
    });
    act(() => {
      result.current.sendMessage('about product', { product: sampleProduct });
    });

    const { tempId } = result.current.messages[0];
    emit('message', {
      type: 'message',
      messageId: 'm1',
      sessionId: 's1',
      senderId: 'user-a',
      senderRole: 'FREE',
      content: 'about product',
      date: '2026-12-22T10:00:00.000Z',
      product: sampleProduct,
      productId: 'prod-1',
    });

    emit('ack', {
      type: 'ack',
      success: true,
      tempId,
      messageId: 'm1',
      date: '2026-12-22T10:00:00.000Z',
      product: null,
      productId: null,
    });

    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toMatchObject({
      messageId: 'm1',
      status: 'sent',
      product: null,
      productId: null,
    });
  });

  it('updates the last message and moves the chat to the front on a staff echoed reply without fetching', () => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN' },
      accessToken: 'token-admin',
    });
    const fetchMock = respondWith([]);
    vi.stubGlobal('fetch', fetchMock);

    const first = {
      id: 's1',
      status: 'ACTIVE',
      users: [{ id: 'u1' }],
      updatedAt: '2026-12-22T10:05:00.000Z',
      messages: [
        {
          senderId: 'u1',
          senderRole: 'FREE',
          content: 'first',
          createdAt: '2026-12-22T10:05:00.000Z',
        },
      ],
    } as never;
    const second = {
      id: 's2',
      status: 'ACTIVE',
      users: [{ id: 'u2' }],
      updatedAt: '2026-12-22T10:00:00.000Z',
      messages: [
        {
          senderId: 'u2',
          senderRole: 'FREE',
          content: 'need help',
          createdAt: '2026-12-22T10:00:00.000Z',
        },
      ],
    } as never;

    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setSessions([first, second]);
    });

    emit('message', {
      type: 'message',
      messageId: 'm2',
      sessionId: 's2',
      senderId: 'admin-1',
      senderRole: 'ADMIN',
      senderName: 'Admin',
      content: 'on it',
      date: '2026-12-22T10:10:00.000Z',
    });

    expect(result.current.sessions.map((s) => s.id)).toEqual(['s2', 's1']);
    expect(result.current.sessions[0]).toMatchObject({
      id: 's2',
      status: 'ACTIVE',
      users: [{ id: 'u2' }],
      updatedAt: '2026-12-22T10:10:00.000Z',
      messages: [
        {
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          senderName: 'Admin',
          content: 'on it',
          createdAt: '2026-12-22T10:10:00.000Z',
        },
      ],
    });
    expect(result.current.sessions[1]).toBe(first);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('updates a non-open chat on a customer message without touching open messages', () => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN' },
      accessToken: 'token-admin',
    });
    const fetchMock = respondWith([]);
    vi.stubGlobal('fetch', fetchMock);

    const openChat = {
      id: 's1',
      status: 'ACTIVE',
      users: [{ id: 'u1' }],
      updatedAt: '2026-12-22T10:05:00.000Z',
      messages: [
        {
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'replied',
          createdAt: '2026-12-22T10:05:00.000Z',
        },
      ],
    } as never;
    const otherChat = {
      id: 's2',
      status: 'ACTIVE',
      users: [{ id: 'u2' }],
      updatedAt: '2026-12-22T10:00:00.000Z',
      messages: [
        {
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'done',
          createdAt: '2026-12-22T10:00:00.000Z',
        },
      ],
    } as never;

    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setSessions([openChat, otherChat]);
      result.current.setCurrentSession(openChat);
      result.current.setMessages([
        {
          type: 'message',
          messageId: 'm1',
          sessionId: 's1',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'replied',
          status: 'sent',
        } as never,
      ]);
    });

    emit('message', {
      type: 'message',
      messageId: 'm-other',
      sessionId: 's2',
      senderId: 'u2',
      senderRole: 'FREE',
      content: 'follow up',
      date: '2026-12-22T10:15:00.000Z',
    });

    expect(result.current.sessions.map((s) => s.id)).toEqual(['s2', 's1']);
    expect(result.current.sessions[0]).toMatchObject({
      id: 's2',
      updatedAt: '2026-12-22T10:15:00.000Z',
      messages: [
        {
          senderId: 'u2',
          senderRole: 'FREE',
          content: 'follow up',
          createdAt: '2026-12-22T10:15:00.000Z',
        },
      ],
    });
    expect(result.current.sessions[1]).toBe(openChat);
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0].messageId).toBe('m1');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ignores an older message so it cannot roll the session list back', () => {
    const first = {
      id: 's1',
      status: 'ACTIVE',
      users: [],
      updatedAt: '2026-12-22T10:20:00.000Z',
      messages: [
        {
          senderId: 'u1',
          senderRole: 'FREE',
          content: 'latest',
          createdAt: '2026-12-22T10:20:00.000Z',
        },
      ],
    } as never;
    const second = {
      id: 's2',
      status: 'ACTIVE',
      users: [],
      updatedAt: '2026-12-22T10:10:00.000Z',
      messages: [
        {
          senderId: 'admin-1',
          senderRole: 'ADMIN',
          content: 'newer',
          createdAt: '2026-12-22T10:10:00.000Z',
        },
      ],
    } as never;

    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setSessions([first, second]);
    });

    emit('message', {
      type: 'message',
      messageId: 'm-old',
      sessionId: 's2',
      senderId: 'u2',
      senderRole: 'FREE',
      content: 'stale',
      date: '2026-12-22T10:05:00.000Z',
    });

    expect(result.current.sessions).toEqual([first, second]);
    expect(result.current.sessions[1]).toBe(second);
  });

  it('fetches sessions once when staff receives a message for an unknown session', async () => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN' },
      accessToken: 'token-admin',
    });
    const fetchMock = respondWith([session('s-new'), session('s1')]);
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setSessions([session('s1')]);
    });

    emit('message', {
      type: 'message',
      messageId: 'm-new',
      sessionId: 's-new',
      senderId: 'u-new',
      senderRole: 'FREE',
      content: 'brand new chat',
      date: '2026-12-22T10:20:00.000Z',
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.sessions.map((s) => s.id)).toEqual(['s-new', 's1']);
  });

  it('loads the chat when a customer gets a message in one staff just started', async () => {
    const fetchMock = respondWith([session('s-new')]);
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useChatContext(), { wrapper });

    emit('message', {
      type: 'message',
      messageId: 'm-new',
      sessionId: 's-new',
      senderId: 'admin-1',
      senderRole: 'ADMIN',
      content: 'About your order',
    });

    await waitFor(() =>
      expect(result.current.sessions.map((s) => s.id)).toEqual(['s-new']),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('opens the existing chat when starting one answers 409', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 409,
        json: async () => ({ success: false, data: session('s-open') }),
      }),
    );
    const { result } = renderHook(() => useChatContext(), { wrapper });

    await act(async () => {
      await result.current.createSession();
    });

    expect(result.current.currentSession?.id).toBe('s-open');
  });

  it('opens, updates sessionId while open, and closes the chat popup', () => {
    const { result } = renderHook(() => useChatContext(), { wrapper });

    expect(result.current.isChatPopupOpen).toBe(false);
    expect(result.current.chatPopupSessionId).toBeUndefined();

    act(() => {
      result.current.openChatPopup('s1');
    });
    expect(result.current.isChatPopupOpen).toBe(true);
    expect(result.current.chatPopupSessionId).toBe('s1');

    act(() => {
      result.current.openChatPopup('s2');
    });
    expect(result.current.isChatPopupOpen).toBe(true);
    expect(result.current.chatPopupSessionId).toBe('s2');

    act(() => {
      result.current.closeChatPopup();
    });
    expect(result.current.isChatPopupOpen).toBe(false);
    expect(result.current.chatPopupSessionId).toBeUndefined();
  });

  it('keeps the popup open when it was requested before the user loaded', () => {
    mockUseUserContext.mockReturnValue({
      user: undefined,
      accessToken: undefined,
    });
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });

    act(() => {
      result.current.openChatPopup('s1');
    });
    mockUseUserContext.mockReturnValue({
      user: { id: 'user-a', grade: 'FREE' },
      accessToken: 'token-a',
    });
    rerender();

    expect(result.current.isChatPopupOpen).toBe(true);
    expect(result.current.chatPopupSessionId).toBe('s1');
  });

  it('closes the chat popup when the signed-in user changes', () => {
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });

    act(() => {
      result.current.openChatPopup('s1');
    });
    expect(result.current.isChatPopupOpen).toBe(true);

    mockUseUserContext.mockReturnValue({
      user: { id: 'user-b', grade: 'FREE' },
      accessToken: 'token-b',
    });
    rerender();

    expect(result.current.isChatPopupOpen).toBe(false);
    expect(result.current.chatPopupSessionId).toBeUndefined();
  });

  it('keeps unsent messages when switching to another chat while offline and back', async () => {
    const s1 = session('s1');
    const s2 = session('s2');
    vi.stubGlobal('fetch', respondWith([s1, s2]));
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });

    act(() => {
      result.current.setSessions([s1, s2]);
      result.current.setCurrentSession(s1);
    });

    wsState.isConnected = false;
    rerender();

    act(() => {
      result.current.sendMessage('queued offline');
    });
    const { tempId } = result.current.messages[0];

    await act(async () => {
      await result.current.joinSession('s2');
    });
    expect(result.current.currentSession?.id).toBe('s2');
    expect(result.current.messages).toEqual([]);

    await act(async () => {
      await result.current.joinSession('s1');
    });
    expect(result.current.currentSession?.id).toBe('s1');
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toMatchObject({
      tempId,
      sessionId: 's1',
      content: 'queued offline',
      status: 'sending',
    });
  });

  it('resends hidden sending messages on reconnect while another chat is open', async () => {
    const s1 = session('s1');
    const s2 = session('s2');
    vi.stubGlobal('fetch', respondWith([s1, s2]));
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });

    act(() => {
      result.current.setSessions([s1, s2]);
      result.current.setCurrentSession(s1);
    });

    wsState.isConnected = false;
    rerender();

    act(() => {
      result.current.sendMessage('from s1');
    });
    const { tempId } = result.current.messages[0];

    await act(async () => {
      await result.current.joinSession('s2');
    });
    mockSend.mockClear();

    wsState.isConnected = true;
    await act(async () => {
      rerender();
    });

    const resent = mockSend.mock.calls
      .map(([p]) => p)
      .filter((p) => p.type === 'message');
    expect(resent).toHaveLength(1);
    expect(resent[0]).toMatchObject({
      type: 'message',
      tempId,
      sessionId: 's1',
      content: 'from s1',
    });
  });

  it('removes a hidden unsent message on success ack and on incoming message broadcast', async () => {
    const s1 = session('s1');
    const s2 = session('s2');
    vi.stubGlobal('fetch', respondWith([s1, s2]));
    const { result } = renderHook(() => useChatContext(), { wrapper });

    act(() => {
      result.current.setSessions([s1, s2]);
      result.current.setCurrentSession(s1);
    });
    act(() => {
      result.current.sendMessage('acked hidden');
      result.current.sendMessage('broadcast hidden');
    });
    const [first, second] = result.current.messages;

    await act(async () => {
      await result.current.joinSession('s2');
    });

    emit('ack', {
      type: 'ack',
      success: true,
      tempId: first.tempId,
      messageId: 'm-first',
      date: '2026-12-22T10:00:00.000Z',
    });
    emit('message', {
      type: 'message',
      messageId: 'm-second',
      tempId: second.tempId,
      sessionId: 's1',
      senderId: 'user-a',
      senderRole: 'FREE',
      content: 'broadcast hidden',
      date: '2026-12-22T10:00:01.000Z',
    });

    await act(async () => {
      await result.current.joinSession('s1');
    });
    expect(result.current.messages).toEqual([]);
  });

  it('closed_session ack for a hidden message marks it error and leaves the open session ACTIVE', async () => {
    const s1 = session('s1');
    const s2 = session('s2');
    vi.stubGlobal('fetch', respondWith([s1, s2]));
    const { result } = renderHook(() => useChatContext(), { wrapper });

    act(() => {
      result.current.setSessions([s1, s2]);
      result.current.setCurrentSession(s1);
    });
    act(() => {
      result.current.sendMessage('to closed s1');
    });
    const { tempId } = result.current.messages[0];

    await act(async () => {
      await result.current.joinSession('s2');
    });

    emit('ack', {
      type: 'ack',
      success: false,
      tempId,
      error: 'closed_session',
    });

    expect(result.current.currentSession?.id).toBe('s2');
    expect(result.current.currentSession?.status).toBe('ACTIVE');

    await act(async () => {
      await result.current.joinSession('s1');
    });
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toMatchObject({
      tempId,
      status: 'error',
    });
  });

  it('marks a hidden message error on timeout and shows it on return', async () => {
    vi.useFakeTimers();
    try {
      const s1 = session('s1');
      const s2 = session('s2');
      vi.stubGlobal('fetch', respondWith([s1, s2]));
      const { result } = renderHook(() => useChatContext(), { wrapper });

      act(() => {
        result.current.setSessions([s1, s2]);
        result.current.setCurrentSession(s1);
      });
      act(() => {
        result.current.sendMessage('slow msg');
      });
      const { tempId } = result.current.messages[0];

      await act(async () => {
        await result.current.joinSession('s2');
      });

      act(() => {
        vi.advanceTimersByTime(CHAT_SEND_TIMEOUT_MS);
      });

      await act(async () => {
        await result.current.joinSession('s1');
      });
      expect(result.current.messages).toHaveLength(1);
      expect(result.current.messages[0]).toMatchObject({
        tempId,
        status: 'error',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps unsent messages when rejoining the same chat', async () => {
    const s1 = session('s1');
    vi.stubGlobal('fetch', respondWith([s1]));
    const { result } = renderHook(() => useChatContext(), { wrapper });

    act(() => {
      result.current.setSessions([s1]);
      result.current.setCurrentSession(s1);
    });
    act(() => {
      result.current.sendMessage('still here');
    });
    const { tempId } = result.current.messages[0];

    await act(async () => {
      await result.current.joinSession('s1');
    });

    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toMatchObject({
      tempId,
      content: 'still here',
      status: 'sending',
    });
  });

  it('drops hidden unsent messages when the signed-in user changes', async () => {
    const s1 = session('s1');
    const s2 = session('s2');
    vi.stubGlobal('fetch', respondWith([s1, s2]));
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });

    act(() => {
      result.current.setSessions([s1, s2]);
      result.current.setCurrentSession(s1);
    });
    act(() => {
      result.current.sendMessage('user a draft');
    });

    await act(async () => {
      await result.current.joinSession('s2');
    });

    mockUseUserContext.mockReturnValue({
      user: { id: 'user-b', grade: 'FREE' },
      accessToken: 'token-b',
    });
    rerender();

    act(() => {
      result.current.setSessions([s1, s2]);
    });
    await act(async () => {
      await result.current.joinSession('s1');
    });

    expect(result.current.messages).toEqual([]);
  });

  it('resets loadOlder after timeout so it can be called again', () => {
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useChatContext(), { wrapper });
      act(() => {
        result.current.setCurrentSession(session('s1'));
      });

      const page = Array.from({ length: CHAT_MESSAGES_PAGE_SIZE }, (_, i) => ({
        id: `m${i}`,
        sessionId: 's1',
        senderId: 'user-a',
        senderRole: 'FREE',
        content: `msg ${i}`,
        createdAt: new Date(Date.UTC(2026, 11, 22, 10, 0, i)).toISOString(),
      }));
      emit('history', { type: 'history', sessionId: 's1', messages: page });

      mockSend.mockClear();
      act(() => {
        result.current.loadOlder();
      });
      expect(result.current.isLoadingOlder).toBe(true);
      expect(mockSend).toHaveBeenCalledTimes(1);

      act(() => {
        vi.advanceTimersByTime(CHAT_LOAD_OLDER_TIMEOUT_MS - 1);
      });
      expect(result.current.isLoadingOlder).toBe(true);

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(result.current.isLoadingOlder).toBe(false);
      expect(result.current.hasOlder).toBe(true);

      act(() => {
        result.current.loadOlder();
      });
      expect(result.current.isLoadingOlder).toBe(true);
      expect(mockSend).toHaveBeenCalledTimes(2);
      expect(mockSend).toHaveBeenLastCalledWith({
        type: 'get_messages',
        sessionId: 's1',
        cursorId: 'm0',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('loadSessions returns null on failure and joinSession returns false', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')));
    const { result } = renderHook(() => useChatContext(), { wrapper });

    let loaded: unknown = 'unset';
    let joined = true;
    await act(async () => {
      loaded = await result.current.loadSessions();
      joined = await result.current.joinSession('s1');
    });

    expect(loaded).toBeNull();
    expect(joined).toBe(false);
  });

  it('markSessionAnswered PATCHes /api/chat/message, marks last message read without reordering, broadcasts session_update, and keeps the chat open', async () => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN' },
      accessToken: 'token-admin',
    });
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({
        success: true,
        data: { id: 'm2', isRead: true },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const s1 = {
      id: 's1',
      status: 'ACTIVE',
      createdAt: '2026-12-22T08:00:00.000Z',
      updatedAt: '2026-12-22T09:00:00.000Z',
      messages: [
        {
          id: 'm1',
          senderId: 'cust-1',
          senderRole: 'FREE',
          content: 'hi',
          isRead: false,
          createdAt: '2026-12-22T09:00:00.000Z',
        },
      ],
    } as never;
    const s2 = {
      id: 's2',
      status: 'PENDING',
      createdAt: '2026-12-22T08:00:00.000Z',
      updatedAt: '2026-12-22T08:30:00.000Z',
      messages: [
        {
          id: 'm2',
          senderId: 'cust-2',
          senderRole: 'FREE',
          content: 'thanks',
          isRead: false,
          createdAt: '2026-12-22T08:30:00.000Z',
        },
      ],
    } as never;

    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setSessions([s1, s2]);
      result.current.setCurrentSession(s2);
    });

    await act(async () => {
      await result.current.markSessionAnswered('s2');
    });

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/chat/message'),
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ messageId: 'm2', isRead: true }),
      }),
    );
    expect(result.current.sessions.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(result.current.sessions[1].messages?.[0]?.isRead).toBe(true);
    expect(result.current.sessions[1].messages?.[0]?.content).toBe('thanks');
    expect(isChatUnanswered(result.current.sessions[1])).toBe(false);
    expect(result.current.currentSession?.id).toBe('s2');
    expect(result.current.currentSession?.status).toBe('PENDING');
    expect(mockSend).toHaveBeenCalledWith({
      type: 'session_update',
      sessionId: 's2',
      status: 'PENDING',
    });
  });

  it('markSessionAnswered leaves state unchanged on failure', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')));
      const s1 = {
        id: 's1',
        status: 'ACTIVE',
        createdAt: '2026-12-22T08:00:00.000Z',
        updatedAt: '2026-12-22T09:00:00.000Z',
        messages: [
          {
            id: 'm1',
            senderId: 'cust-1',
            senderRole: 'FREE',
            content: 'thanks',
            isRead: false,
            createdAt: '2026-12-22T09:00:00.000Z',
          },
        ],
      } as never;

      const { result } = renderHook(() => useChatContext(), { wrapper });
      act(() => {
        result.current.setSessions([s1]);
      });

      await act(async () => {
        await result.current.markSessionAnswered('s1');
      });

      expect(errorSpy).toHaveBeenCalled();
      expect(result.current.sessions[0].messages?.[0]?.isRead).toBe(false);
      expect(isChatUnanswered(result.current.sessions[0])).toBe(true);
      expect(mockSend).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('a new customer message after marking makes the session unanswered again', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({
        success: true,
        data: { id: 'm1', isRead: true },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const s1 = {
      id: 's1',
      status: 'ACTIVE',
      createdAt: '2026-12-22T08:00:00.000Z',
      updatedAt: '2026-12-22T09:00:00.000Z',
      messages: [
        {
          id: 'm1',
          senderId: 'cust-1',
          senderRole: 'FREE',
          content: 'thanks',
          isRead: false,
          createdAt: '2026-12-22T09:00:00.000Z',
        },
      ],
    } as never;

    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setSessions([s1]);
    });

    await act(async () => {
      await result.current.markSessionAnswered('s1');
    });
    expect(isChatUnanswered(result.current.sessions[0])).toBe(false);

    emit('message', {
      type: 'message',
      messageId: 'm2',
      sessionId: 's1',
      senderId: 'cust-1',
      senderRole: 'FREE',
      content: 'one more question',
      date: '2026-12-22T09:05:00.000Z',
    });

    expect(result.current.sessions[0].messages?.[0]?.messageId).toBe('m2');
    expect(isChatUnanswered(result.current.sessions[0])).toBe(true);
  });

  it('a newer customer message arriving while markSessionAnswered is in flight stays unanswered', async () => {
    let resolveFetch!: (value: unknown) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const s1 = {
      id: 's1',
      status: 'ACTIVE',
      createdAt: '2026-12-22T08:00:00.000Z',
      updatedAt: '2026-12-22T09:00:00.000Z',
      messages: [
        {
          id: 'm1',
          senderId: 'cust-1',
          senderRole: 'FREE',
          content: 'thanks',
          isRead: false,
          createdAt: '2026-12-22T09:00:00.000Z',
        },
      ],
    } as never;

    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setSessions([s1]);
    });

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.markSessionAnswered('s1');
    });

    emit('message', {
      type: 'message',
      messageId: 'm2',
      sessionId: 's1',
      senderId: 'cust-1',
      senderRole: 'FREE',
      content: 'actually wait',
      date: '2026-12-22T09:01:00.000Z',
    });

    await act(async () => {
      resolveFetch({
        json: async () => ({ success: true, data: { id: 'm1', isRead: true } }),
      });
      await pending;
    });

    expect(result.current.sessions[0].messages?.[0]?.messageId).toBe('m2');
    expect(result.current.sessions[0].messages?.[0]?.isRead).not.toBe(true);
    expect(isChatUnanswered(result.current.sessions[0])).toBe(true);
  });

  it('leaves sessions untouched on an order update message while still showing it in the open chat', () => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN' },
      accessToken: 'token-admin',
    });

    const first = {
      id: 's1',
      status: 'ACTIVE',
      users: [{ id: 'u1' }],
      updatedAt: '2026-12-22T10:05:00.000Z',
      messages: [
        {
          senderId: 'u1',
          senderRole: 'FREE',
          content: 'first',
          createdAt: '2026-12-22T10:05:00.000Z',
        },
      ],
    } as never;
    const second = {
      id: 's2',
      status: 'ACTIVE',
      users: [{ id: 'u2' }],
      updatedAt: '2026-12-22T10:00:00.000Z',
      messages: [
        {
          senderId: 'u2',
          senderRole: 'FREE',
          content: 'waiting for reply',
          createdAt: '2026-12-22T10:00:00.000Z',
        },
      ],
    } as never;

    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setSessions([first, second]);
      result.current.setCurrentSession(second);
    });

    emit('message', {
      type: 'message',
      messageId: 'm-upd',
      tempId: orderUpdateTempId('ON_THE_WAY', 'u-1'),
      sessionId: 's2',
      senderId: 'admin-1',
      senderRole: 'ADMIN',
      content: 'Order status updated',
      orderId: 'ord-1',
      date: '2026-12-22T10:15:00.000Z',
    });

    // Session order, preview and awaiting-reply state are untouched
    expect(result.current.sessions).toEqual([first, second]);
    expect(result.current.sessions[1]).toBe(second);
    expect(isChatUnanswered(result.current.sessions[1])).toBe(true);
    // Open conversation still receives the message
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0].messageId).toBe('m-upd');
  });

  it('staff joinSession skips extra loadSessions when the session is already in sessionsRef', async () => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN' },
      accessToken: 'token-admin',
    });
    const fetchMock = respondWith([session('s1')]);
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setSessions([session('s1')]);
    });

    let joined = false;
    await act(async () => {
      joined = await result.current.joinSession('s1');
    });

    expect(joined).toBe(true);
    expect(result.current.currentSession?.id).toBe('s1');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('staff joinSession opens a closed session passed as known without fetching or adding it to sessions', async () => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN' },
      accessToken: 'token-admin',
    });
    const fetchMock = respondWith([]);
    vi.stubGlobal('fetch', fetchMock);

    const openChat = session('s-open');
    const closedChat = session('s-closed', 'CLOSED');
    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setSessions([openChat]);
    });

    let joined = false;
    await act(async () => {
      joined = await result.current.joinSession('s-closed', closedChat);
    });

    expect(joined).toBe(true);
    expect(result.current.currentSession?.id).toBe('s-closed');
    expect(result.current.sessions.map((s) => s.id)).toEqual(['s-open']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('staff joinSession falls back to GET /api/chat/session?id= for a closed chat without adding it to sessions', async () => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN' },
      accessToken: 'token-admin',
    });
    const closedChat = session('s-closed', 'CLOSED');
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('?id=s-closed')) {
        return { json: async () => ({ success: true, data: [closedChat] }) };
      }
      return {
        json: async () => ({ success: true, data: [session('s-open')] }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useChatContext(), { wrapper });

    let joined = false;
    await act(async () => {
      joined = await result.current.joinSession('s-closed');
    });

    expect(joined).toBe(true);
    expect(result.current.currentSession?.id).toBe('s-closed');
    expect(result.current.sessions.map((s) => s.id)).toEqual(['s-open']);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/chat/session?id=s-closed'),
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('staff joinSession returns false when both loadSessions and ?id= miss', async () => {
    mockUseUserContext.mockReturnValue({
      user: { id: 'admin-1', grade: 'ADMIN' },
      accessToken: 'token-admin',
    });
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({ success: true, data: [] as never[] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useChatContext(), { wrapper });

    let joined = true;
    await act(async () => {
      joined = await result.current.joinSession('missing');
    });

    expect(joined).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('customer joinSession still refreshes sessions after join and never calls ?id=', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({ success: true, data: [session('s1')] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useChatContext(), { wrapper });
    act(() => {
      result.current.setSessions([session('s1')]);
    });

    await act(async () => {
      await result.current.joinSession('s1');
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockClear();
    let missingJoined = true;
    await act(async () => {
      missingJoined = await result.current.joinSession('nope');
    });
    expect(missingJoined).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).not.toContain('?id=');
  });

  const makeHistoryRow = (
    id: string,
    sessionId: string,
    index: number,
    extra: Record<string, unknown> = {},
  ) => ({
    id,
    sessionId,
    senderId: 'user-a',
    senderRole: 'FREE',
    content: `msg ${id}`,
    createdAt: new Date(Date.UTC(2026, 11, 22, 10, 0, index)).toISOString(),
    ...extra,
  });

  it('retries history up to max tries, marks failed, and restarts from try 1 on retry', async () => {
    vi.useFakeTimers();
    try {
      const s1 = session('s1');
      vi.stubGlobal('fetch', respondWith([s1]));
      const { result } = renderHook(() => useChatContext(), { wrapper });

      expect(result.current.historyStatus).toBe('idle');

      act(() => {
        result.current.setSessions([s1]);
      });
      await act(async () => {
        await result.current.joinSession('s1');
      });

      expect(result.current.historyStatus).toBe('loading');
      const getMessagesCalls = () =>
        mockSend.mock.calls
          .map(([p]) => p)
          .filter((p) => p.type === 'get_messages');
      expect(getMessagesCalls()).toHaveLength(1);
      expect(getMessagesCalls()[0]).toEqual({
        type: 'get_messages',
        sessionId: 's1',
        cursorId: undefined,
      });

      act(() => {
        vi.advanceTimersByTime(CHAT_HISTORY_TIMEOUT_MS - 1);
      });
      expect(getMessagesCalls()).toHaveLength(1);
      expect(result.current.historyStatus).toBe('loading');

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(getMessagesCalls()).toHaveLength(2);
      expect(result.current.historyStatus).toBe('loading');

      act(() => {
        vi.advanceTimersByTime(CHAT_HISTORY_TIMEOUT_MS);
      });
      expect(getMessagesCalls()).toHaveLength(CHAT_HISTORY_MAX_TRIES);
      expect(result.current.historyStatus).toBe('loading');

      act(() => {
        vi.advanceTimersByTime(CHAT_HISTORY_TIMEOUT_MS);
      });
      expect(getMessagesCalls()).toHaveLength(CHAT_HISTORY_MAX_TRIES);
      expect(result.current.historyStatus).toBe('failed');

      // No further sends after failure
      act(() => {
        vi.advanceTimersByTime(CHAT_HISTORY_TIMEOUT_MS * 2);
      });
      expect(getMessagesCalls()).toHaveLength(CHAT_HISTORY_MAX_TRIES);

      // Retry button calls loadMessages and starts again from try 1
      mockSend.mockClear();
      await act(async () => {
        await result.current.loadMessages('s1');
      });
      expect(result.current.historyStatus).toBe('loading');
      expect(getMessagesCalls()).toHaveLength(1);

      act(() => {
        vi.advanceTimersByTime(CHAT_HISTORY_TIMEOUT_MS);
      });
      expect(getMessagesCalls()).toHaveLength(2);

      emit('history', {
        type: 'history',
        sessionId: 's1',
        cursorId: null,
        messages: [makeHistoryRow('m1', 's1', 1)],
      });
      expect(result.current.historyStatus).toBe('ready');

      act(() => {
        vi.advanceTimersByTime(CHAT_HISTORY_TIMEOUT_MS * 3);
      });
      expect(getMessagesCalls()).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('recovers from failed when a late newest history page arrives, but ignores older pages', async () => {
    vi.useFakeTimers();
    try {
      const s1 = session('s1');
      vi.stubGlobal('fetch', respondWith([s1]));
      const { result } = renderHook(() => useChatContext(), { wrapper });

      act(() => {
        result.current.setSessions([s1]);
      });
      await act(async () => {
        await result.current.joinSession('s1');
      });

      act(() => {
        vi.advanceTimersByTime(
          CHAT_HISTORY_TIMEOUT_MS * CHAT_HISTORY_MAX_TRIES,
        );
      });
      expect(result.current.historyStatus).toBe('failed');

      // An older page does not resolve newest history status
      emit('history', {
        type: 'history',
        sessionId: 's1',
        cursorId: 'm0',
        messages: [makeHistoryRow('m-old', 's1', 0)],
      });
      expect(result.current.historyStatus).toBe('failed');

      // Late newest page resolves to ready
      emit('history', {
        type: 'history',
        sessionId: 's1',
        cursorId: null,
        messages: [makeHistoryRow('m1', 's1', 1)],
      });
      expect(result.current.historyStatus).toBe('ready');
      expect(result.current.messages.map((m) => m.messageId)).toEqual([
        'm-old',
        'm1',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores duplicate loadMessages while pending and cancels old pending on session switch', async () => {
    vi.useFakeTimers();
    try {
      const s1 = session('s1');
      const s2 = session('s2');
      vi.stubGlobal('fetch', respondWith([s1, s2]));
      const { result } = renderHook(() => useChatContext(), { wrapper });

      act(() => {
        result.current.setSessions([s1, s2]);
      });
      await act(async () => {
        await result.current.joinSession('s1');
        await result.current.loadMessages('s1');
      });

      const calls = () =>
        mockSend.mock.calls
          .map(([p]) => p)
          .filter((p) => p.type === 'get_messages');
      expect(calls()).toHaveLength(1);
      expect(calls()[0].sessionId).toBe('s1');

      // Switching to s2 cancels s1's pending retry timer
      await act(async () => {
        await result.current.joinSession('s2');
      });
      expect(calls().map((c) => c.sessionId)).toEqual(['s1', 's2']);

      act(() => {
        vi.advanceTimersByTime(CHAT_HISTORY_TIMEOUT_MS);
      });
      expect(calls().map((c) => c.sessionId)).toEqual(['s1', 's2', 's2']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps historyStatus ready during refresh and never fails when server messages are on screen', async () => {
    vi.useFakeTimers();
    try {
      const s1 = session('s1');
      vi.stubGlobal('fetch', respondWith([s1]));
      const { result } = renderHook(() => useChatContext(), { wrapper });

      act(() => {
        result.current.setSessions([s1]);
      });
      await act(async () => {
        await result.current.joinSession('s1');
      });
      emit('history', {
        type: 'history',
        sessionId: 's1',
        cursorId: null,
        messages: [makeHistoryRow('m1', 's1', 1)],
      });
      expect(result.current.historyStatus).toBe('ready');

      mockSend.mockClear();
      await act(async () => {
        await result.current.loadMessages('s1');
      });
      expect(result.current.historyStatus).toBe('ready');

      act(() => {
        vi.advanceTimersByTime(
          CHAT_HISTORY_TIMEOUT_MS * CHAT_HISTORY_MAX_TRIES,
        );
      });
      expect(result.current.historyStatus).toBe('ready');
      expect(
        mockSend.mock.calls.filter(([p]) => p.type === 'get_messages'),
      ).toHaveLength(CHAT_HISTORY_MAX_TRIES);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sets historyStatus on offline joinSession, lets first connect loadMessages work, and sets ready on createSession', async () => {
    wsState.isConnected = false;
    const s1 = session('s1');
    const s2 = session('s2');
    vi.stubGlobal('fetch', respondWith([s1]));
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });

    act(() => {
      result.current.setSessions([s1]);
    });
    await act(async () => {
      await result.current.joinSession('s1');
    });

    expect(result.current.currentSession?.id).toBe('s1');
    expect(result.current.historyStatus).toBe('loading');
    expect(mockSend).not.toHaveBeenCalled();

    // First connection ever: resync does not fire, panel effect calls loadMessages
    wsState.isConnected = true;
    rerender();
    expect(mockSend).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.loadMessages('s1');
    });
    expect(mockSend).toHaveBeenCalledWith({
      type: 'get_messages',
      sessionId: 's1',
      cursorId: undefined,
    });

    emit('history', {
      type: 'history',
      sessionId: 's1',
      cursorId: null,
      messages: [makeHistoryRow('m1', 's1', 1)],
    });
    expect(result.current.historyStatus).toBe('ready');

    // Offline join into a cached session sets ready immediately
    await act(async () => {
      await result.current.joinSession('s1');
    });
    wsState.isConnected = false;
    rerender();
    await act(async () => {
      await result.current.joinSession('s1');
    });
    expect(result.current.historyStatus).toBe('ready');

    // createSession sets ready
    vi.stubGlobal('fetch', respondWith(s2));
    await act(async () => {
      await result.current.createSession();
    });
    expect(result.current.currentSession?.id).toBe('s2');
    expect(result.current.historyStatus).toBe('ready');
  });

  it('clears pending timer on disconnect while keeping status, resyncs on reconnect, and sets ready if customer chat closed', async () => {
    vi.useFakeTimers();
    try {
      const s1 = session('s1');
      vi.stubGlobal('fetch', respondWith([s1]));
      const { result, rerender } = renderHook(() => useChatContext(), {
        wrapper,
      });

      act(() => {
        result.current.setSessions([s1]);
      });
      await act(async () => {
        await result.current.joinSession('s1');
      });
      expect(result.current.historyStatus).toBe('loading');

      // Disconnect stops retries and keeps 'loading'
      wsState.isConnected = false;
      rerender();
      mockSend.mockClear();

      act(() => {
        vi.advanceTimersByTime(
          CHAT_HISTORY_TIMEOUT_MS * CHAT_HISTORY_MAX_TRIES,
        );
      });
      expect(mockSend).not.toHaveBeenCalled();
      expect(result.current.historyStatus).toBe('loading');

      // Reconnect while still active -> resync requests again with retries
      wsState.isConnected = true;
      await act(async () => {
        rerender();
      });
      expect(mockSend).toHaveBeenCalledWith({
        type: 'get_messages',
        sessionId: 's1',
      });
      expect(result.current.historyStatus).toBe('loading');

      // Disconnect again, then reconnect when session was CLOSED while offline
      wsState.isConnected = false;
      rerender();
      mockSend.mockClear();
      vi.stubGlobal('fetch', respondWith([]));

      wsState.isConnected = true;
      await act(async () => {
        rerender();
      });
      expect(result.current.currentSession?.status).toBe('CLOSED');
      expect(result.current.historyStatus).toBe('ready');
      expect(mockSend).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears timers and cache on user change/unmount, resets status to idle, and clears drafts on user change or sign-out only', async () => {
    vi.useFakeTimers();
    try {
      setChatDraft('user-a', 's1', 'saved before mount');

      mockUseUserContext.mockReturnValue({
        user: undefined,
        accessToken: undefined,
      });
      const { result, rerender, unmount } = renderHook(() => useChatContext(), {
        wrapper,
      });

      // First load with user does NOT clear drafts
      mockUseUserContext.mockReturnValue({
        user: { id: 'user-a', grade: 'FREE' },
        accessToken: 'token-a',
      });
      rerender();
      expect(getChatDraft('user-a', 's1')).toBe('saved before mount');

      const s1 = session('s1');
      vi.stubGlobal('fetch', respondWith([s1]));
      act(() => {
        result.current.setSessions([s1]);
      });
      await act(async () => {
        await result.current.joinSession('s1');
      });
      expect(result.current.historyStatus).toBe('loading');

      // Switching user clears pending timer, sets idle, and clears drafts
      mockSend.mockClear();
      mockUseUserContext.mockReturnValue({
        user: { id: 'user-b', grade: 'FREE' },
        accessToken: 'token-b',
      });
      rerender();

      expect(result.current.historyStatus).toBe('idle');
      expect(getChatDraft('user-a', 's1')).toBe('');

      act(() => {
        vi.advanceTimersByTime(
          CHAT_HISTORY_TIMEOUT_MS * CHAT_HISTORY_MAX_TRIES,
        );
      });
      expect(mockSend).not.toHaveBeenCalled();

      // Sign-out also clears drafts
      setChatDraft('user-b', 's1', 'user b draft');
      mockUseUserContext.mockReturnValue({
        user: undefined,
        accessToken: undefined,
      });
      rerender();
      expect(getChatDraft('user-b', 's1')).toBe('');

      // Unmount clears pending timer
      mockUseUserContext.mockReturnValue({
        user: { id: 'user-b', grade: 'FREE' },
        accessToken: 'token-b',
      });
      rerender();
      act(() => {
        result.current.setSessions([s1]);
      });
      await act(async () => {
        await result.current.joinSession('s1');
      });
      mockSend.mockClear();
      unmount();

      act(() => {
        vi.advanceTimersByTime(
          CHAT_HISTORY_TIMEOUT_MS * CHAT_HISTORY_MAX_TRIES,
        );
      });
      expect(mockSend).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses cursorId to distinguish newest page from pending older page, and falls back when cursorId key is absent', async () => {
    const s1 = session('s1');
    vi.stubGlobal('fetch', respondWith([s1]));
    const { result } = renderHook(() => useChatContext(), { wrapper });

    act(() => {
      result.current.setSessions([s1]);
    });
    await act(async () => {
      await result.current.joinSession('s1');
    });

    const firstPage = Array.from({ length: CHAT_MESSAGES_PAGE_SIZE }, (_, i) =>
      makeHistoryRow(`m${i}`, 's1', i + 100),
    );
    emit('history', {
      type: 'history',
      sessionId: 's1',
      cursorId: null,
      messages: firstPage,
    });
    expect(result.current.hasOlder).toBe(true);

    // Start loading older page
    act(() => {
      result.current.loadOlder();
    });
    expect(result.current.isLoadingOlder).toBe(true);

    // Newest page arrives with cursorId: null while older is in flight -> does NOT reset loadOlder
    emit('history', {
      type: 'history',
      sessionId: 's1',
      cursorId: null,
      messages: [...firstPage, makeHistoryRow('m-newest', 's1', 200)],
    });
    expect(result.current.isLoadingOlder).toBe(true);
    expect(result.current.historyStatus).toBe('ready');
    expect(
      result.current.messages[result.current.messages.length - 1].messageId,
    ).toBe('m-newest');

    // Older page arrives with cursorId -> resets loadOlder
    emit('history', {
      type: 'history',
      sessionId: 's1',
      cursorId: 'm0',
      messages: [makeHistoryRow('older-1', 's1', 1)],
    });
    expect(result.current.isLoadingOlder).toBe(false);
    expect(result.current.hasOlder).toBe(false);

    // Legacy server omits cursorId key while older is pending -> treated as older page
    const s2 = session('s2');
    act(() => {
      result.current.setSessions([s1, s2]);
    });
    await act(async () => {
      await result.current.joinSession('s2');
    });
    const s2Page = Array.from({ length: CHAT_MESSAGES_PAGE_SIZE }, (_, i) =>
      makeHistoryRow(`s2-${i}`, 's2', i + 100),
    );
    emit('history', {
      type: 'history',
      sessionId: 's2',
      messages: s2Page,
    });
    act(() => {
      result.current.loadOlder();
    });
    expect(result.current.isLoadingOlder).toBe(true);

    emit('history', {
      type: 'history',
      sessionId: 's2',
      messages: [makeHistoryRow('s2-old', 's2', 1)],
    });
    expect(result.current.isLoadingOlder).toBe(false);
    expect(result.current.hasOlder).toBe(false);
    expect(result.current.messages[0].messageId).toBe('s2-old');
  });

  it('caches recently opened chats in memory, restores with unsent and hasOlder, refreshes, trims to page size, and handles rejoin/undefined currentSession', async () => {
    const s1 = session('s1');
    const s2 = session('s2');
    vi.stubGlobal('fetch', respondWith([s1, s2]));
    const { result } = renderHook(() => useChatContext(), { wrapper });

    act(() => {
      result.current.setSessions([s1, s2]);
    });
    await act(async () => {
      await result.current.joinSession('s1');
    });

    // Load more than one page in s1 (newest page + older page)
    const s1Newest = Array.from({ length: CHAT_MESSAGES_PAGE_SIZE }, (_, i) =>
      makeHistoryRow(`m${i + 10}`, 's1', i + 10),
    );
    emit('history', {
      type: 'history',
      sessionId: 's1',
      cursorId: null,
      messages: s1Newest,
    });
    act(() => {
      result.current.loadOlder();
    });
    emit('history', {
      type: 'history',
      sessionId: 's1',
      cursorId: 'm10',
      messages: [makeHistoryRow('m1', 's1', 1), makeHistoryRow('m2', 's1', 2)],
    });
    // hasOlder became false after small older page, but total is 52 > 50
    expect(result.current.hasOlder).toBe(false);
    expect(result.current.messages).toHaveLength(CHAT_MESSAGES_PAGE_SIZE + 2);

    // Add an unsent message in s1 and also clear currentSession (like Back button)
    act(() => {
      result.current.sendMessage('unsent in s1');
    });
    const unsentTempId =
      result.current.messages[result.current.messages.length - 1].tempId;

    act(() => {
      result.current.setCurrentSession(undefined);
    });

    // Open s2 (caches s1 by messages' own sessionId even though currentSession is undefined)
    await act(async () => {
      await result.current.joinSession('s2');
    });
    expect(result.current.currentSession?.id).toBe('s2');
    expect(result.current.messages).toEqual([]);
    expect(result.current.historyStatus).toBe('loading');

    // Never persisted to storage
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    // Switch back to s1 -> cached newest 50 + unsent shown immediately, hasOlder true (trimmed), still requests newest page
    mockSend.mockClear();
    await act(async () => {
      await result.current.joinSession('s1');
    });
    expect(result.current.historyStatus).toBe('ready');
    expect(result.current.hasOlder).toBe(true);
    expect(result.current.messages).toHaveLength(CHAT_MESSAGES_PAGE_SIZE + 1);
    expect(result.current.messages[0].messageId).toBe('m10');
    expect(
      result.current.messages[result.current.messages.length - 1].tempId,
    ).toBe(unsentTempId);
    expect(mockSend).toHaveBeenCalledWith({
      type: 'get_messages',
      sessionId: 's1',
      cursorId: undefined,
    });

    // Rejoining s1 while already on screen keeps its messages and refreshes once previous request settles
    emit('history', {
      type: 'history',
      sessionId: 's1',
      cursorId: null,
      messages: s1Newest,
    });
    mockSend.mockClear();
    await act(async () => {
      await result.current.joinSession('s1');
    });
    expect(result.current.historyStatus).toBe('ready');
    expect(result.current.messages).toHaveLength(CHAT_MESSAGES_PAGE_SIZE + 1);
    expect(mockSend).toHaveBeenCalledWith({
      type: 'get_messages',
      sessionId: 's1',
      cursorId: undefined,
    });

    // Messages without sessionId are not cached
    act(() => {
      result.current.setMessages([
        { type: 'message', messageId: 'orphan', content: 'no sid' } as never,
      ]);
    });
    await act(async () => {
      await result.current.joinSession('s2');
    });
    expect(result.current.messages).toEqual([]);
  });

  it('evicts the least recently used cached session beyond CHAT_CACHE_SESSIONS and clears cache on user change', async () => {
    const allSessions = Array.from(
      { length: CHAT_CACHE_SESSIONS + 2 },
      (_, i) => session(`c-${i}`),
    );
    vi.stubGlobal('fetch', respondWith(allSessions));
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });

    act(() => {
      result.current.setSessions(allSessions);
    });

    // Visit c-0 .. c-10 (11 chats -> c-0 is evicted when c-10 is stashed on moving to c-11)
    for (let i = 0; i <= CHAT_CACHE_SESSIONS; i += 1) {
      await act(async () => {
        await result.current.joinSession(`c-${i}`);
      });
      emit('history', {
        type: 'history',
        sessionId: `c-${i}`,
        cursorId: null,
        messages: [makeHistoryRow(`msg-${i}`, `c-${i}`, i)],
      });
    }
    await act(async () => {
      await result.current.joinSession(`c-${CHAT_CACHE_SESSIONS + 1}`);
    });

    // c-0 was evicted
    await act(async () => {
      await result.current.joinSession('c-0');
    });
    expect(result.current.messages).toEqual([]);
    expect(result.current.historyStatus).toBe('loading');

    // c-1 is still cached
    await act(async () => {
      await result.current.joinSession('c-1');
    });
    expect(result.current.messages.map((m) => m.messageId)).toEqual(['msg-1']);
    expect(result.current.historyStatus).toBe('ready');

    // User change clears cache
    mockUseUserContext.mockReturnValue({
      user: { id: 'user-b', grade: 'FREE' },
      accessToken: 'token-b',
    });
    rerender();

    act(() => {
      result.current.setSessions(allSessions);
    });
    await act(async () => {
      await result.current.joinSession('c-1');
    });
    expect(result.current.messages).toEqual([]);
    expect(result.current.historyStatus).toBe('loading');
  });

  it('updates existing messages on newest page merge including removing reactions when omitted', async () => {
    const s1 = session('s1');
    vi.stubGlobal('fetch', respondWith([s1]));
    const { result } = renderHook(() => useChatContext(), { wrapper });

    act(() => {
      result.current.setSessions([s1]);
    });
    await act(async () => {
      await result.current.joinSession('s1');
    });

    emit('history', {
      type: 'history',
      sessionId: 's1',
      cursorId: null,
      messages: [
        makeHistoryRow('m1', 's1', 1, {
          isRead: false,
          reactions: [{ userId: 'admin-1', emoji: '👍' }],
        }),
        makeHistoryRow('m2', 's1', 2, {
          reactions: [{ userId: 'admin-1', emoji: '❤️' }],
        }),
      ],
    });
    expect(result.current.messages[0].isRead).toBe(false);
    expect(result.current.messages[0].reactions).toEqual([
      { userId: 'admin-1', emoji: '👍' },
    ]);

    // Refresh: m1 now read and reaction removed (omitted key), m2 reaction changed, m3 added
    emit('history', {
      type: 'history',
      sessionId: 's1',
      cursorId: null,
      messages: [
        makeHistoryRow('m1', 's1', 1, { isRead: true }),
        makeHistoryRow('m2', 's1', 2, {
          reactions: [{ userId: 'user-a', emoji: '🔥' }],
        }),
        makeHistoryRow('m3', 's1', 3),
      ],
    });

    expect(result.current.messages.map((m) => m.messageId)).toEqual([
      'm1',
      'm2',
      'm3',
    ]);
    expect(result.current.messages[0].isRead).toBe(true);
    expect(result.current.messages[0].reactions).toBeUndefined();
    expect(result.current.messages[1].reactions).toEqual([
      { userId: 'user-a', emoji: '🔥' },
    ]);
  });

  it('replaces server messages and sets hasOlder true on a full newest page with no overlap, while keeping unsent messages', async () => {
    const s1 = session('s1');
    vi.stubGlobal('fetch', respondWith([s1]));
    const { result } = renderHook(() => useChatContext(), { wrapper });

    act(() => {
      result.current.setSessions([s1]);
    });
    await act(async () => {
      await result.current.joinSession('s1');
    });

    emit('history', {
      type: 'history',
      sessionId: 's1',
      cursorId: null,
      messages: [
        makeHistoryRow('old-1', 's1', 1),
        makeHistoryRow('old-2', 's1', 2),
      ],
    });
    expect(result.current.hasOlder).toBe(false);

    // Queue an unsent message
    act(() => {
      result.current.sendMessage('still unsent');
    });
    const unsentTempId = result.current.messages[2].tempId;

    // A full newest page arrives with completely newer messages (no overlap)
    const freshFullPage = Array.from(
      { length: CHAT_MESSAGES_PAGE_SIZE },
      (_, i) => makeHistoryRow(`new-${i}`, 's1', 100 + i),
    );
    emit('history', {
      type: 'history',
      sessionId: 's1',
      cursorId: null,
      messages: freshFullPage,
    });

    expect(result.current.hasOlder).toBe(true);
    expect(result.current.messages).toHaveLength(CHAT_MESSAGES_PAGE_SIZE + 1);
    expect(result.current.messages.some((m) => m.messageId === 'old-1')).toBe(
      false,
    );
    expect(result.current.messages.some((m) => m.messageId === 'old-2')).toBe(
      false,
    );
    expect(result.current.messages.some((m) => m.tempId === unsentTempId)).toBe(
      true,
    );

    // Subsequent partial newest page with overlap preserves hasOlder: true
    emit('history', {
      type: 'history',
      sessionId: 's1',
      cursorId: null,
      messages: [
        makeHistoryRow(`new-${CHAT_MESSAGES_PAGE_SIZE - 1}`, 's1', 149),
        makeHistoryRow('new-extra', 's1', 150),
      ],
    });
    expect(result.current.hasOlder).toBe(true);
    expect(result.current.messages).toHaveLength(CHAT_MESSAGES_PAGE_SIZE + 2);
  });

  it('keeps loading when a live message arrives before the first history page, then sets hasOlder and keeps the live message', async () => {
    const s1 = session('s1');
    vi.stubGlobal('fetch', respondWith([s1]));
    const { result, rerender } = renderHook(() => useChatContext(), {
      wrapper,
    });

    act(() => {
      result.current.setSessions([s1]);
    });
    await act(async () => {
      await result.current.joinSession('s1');
    });
    expect(result.current.historyStatus).toBe('loading');

    // A live broadcast arrives before the first history page
    emit('message', {
      type: 'message',
      messageId: 'm-live',
      sessionId: 's1',
      senderId: 'admin-1',
      senderRole: 'ADMIN',
      content: 'live before history',
      date: new Date(Date.UTC(2026, 11, 22, 10, 5, 0)).toISOString(),
    });
    expect(result.current.messages.map((m) => m.messageId)).toEqual(['m-live']);
    expect(result.current.historyStatus).toBe('loading');

    // Reconnecting while only the live message is on screen keeps 'loading'
    await reconnect(rerender);
    expect(result.current.historyStatus).toBe('loading');
    expect(mockSend).toHaveBeenCalledWith({
      type: 'get_messages',
      sessionId: 's1',
    });

    // First newest history page is full and does not contain m-live:
    // hasOlder must become true and m-live must not be dropped as a gap.
    const firstFullPage = Array.from(
      { length: CHAT_MESSAGES_PAGE_SIZE },
      (_, i) => makeHistoryRow(`hist-${i}`, 's1', i),
    );
    emit('history', {
      type: 'history',
      sessionId: 's1',
      cursorId: null,
      messages: firstFullPage,
    });

    expect(result.current.historyStatus).toBe('ready');
    expect(result.current.hasOlder).toBe(true);
    expect(result.current.messages).toHaveLength(CHAT_MESSAGES_PAGE_SIZE + 1);
    expect(result.current.messages[0].messageId).toBe('hist-0');
    expect(
      result.current.messages[result.current.messages.length - 1].messageId,
    ).toBe('m-live');
  });

  it('createSession 409 sets loading when uncached, ready when cached, requests newest page, and dedupes panel loadMessages', async () => {
    const sOpen = session('s-open');
    const sOther = session('s-other');
    const sNew = session('s-new');
    const conflictFetch = vi.fn().mockResolvedValue({
      status: 409,
      json: async () => ({ success: false, data: sOpen }),
    });
    vi.stubGlobal('fetch', conflictFetch);
    const { result } = renderHook(() => useChatContext(), { wrapper });

    // Uncached 409 -> loading + immediately requests newest page
    await act(async () => {
      await result.current.createSession();
    });
    expect(result.current.currentSession?.id).toBe('s-open');
    expect(result.current.historyStatus).toBe('loading');
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockSend).toHaveBeenCalledWith({
      type: 'get_messages',
      sessionId: 's-open',
      cursorId: undefined,
    });

    // Panel's own loadMessages call is ignored as a duplicate while pending
    await act(async () => {
      await result.current.loadMessages('s-open');
    });
    expect(mockSend).toHaveBeenCalledTimes(1);

    // History arrives -> ready, then switch away so s-open is cached
    emit('history', {
      type: 'history',
      sessionId: 's-open',
      cursorId: null,
      messages: [makeHistoryRow('open-1', 's-open', 1)],
    });
    expect(result.current.historyStatus).toBe('ready');

    act(() => {
      result.current.setSessions([sOpen, sOther]);
    });
    await act(async () => {
      await result.current.joinSession('s-other');
    });

    // Cached 409 -> restores cache, sets ready, still requests newest page
    mockSend.mockClear();
    vi.stubGlobal('fetch', conflictFetch);
    await act(async () => {
      await result.current.createSession();
    });
    expect(result.current.currentSession?.id).toBe('s-open');
    expect(result.current.historyStatus).toBe('ready');
    expect(result.current.messages.map((m) => m.messageId)).toEqual(['open-1']);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockSend).toHaveBeenCalledWith({
      type: 'get_messages',
      sessionId: 's-open',
      cursorId: undefined,
    });

    // Really new chat (success) -> ready and does not fetch history
    mockSend.mockClear();
    vi.stubGlobal('fetch', respondWith(sNew));
    await act(async () => {
      await result.current.createSession();
    });
    expect(result.current.currentSession?.id).toBe('s-new');
    expect(result.current.historyStatus).toBe('ready');
    expect(mockSend).not.toHaveBeenCalled();
  });
});
