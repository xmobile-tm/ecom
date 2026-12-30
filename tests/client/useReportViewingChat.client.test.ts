// @vitest-environment jsdom

import {
  getViewedChatSession,
  setViewedChatSession,
} from '@/pages/lib/chatViewing';
import { useReportViewingChat } from '@/pages/lib/hooks/useReportViewingChat';
import { act, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const wsState = vi.hoisted(() => ({
  isConnected: true,
  send: vi.fn(),
}));

vi.mock('@/pages/lib/WebSocketContext', () => ({
  useWebSocketContext: () => ({
    isConnected: wsState.isConnected,
    send: wsState.send,
    subscribe: () => () => {},
  }),
}));

function Harness({ sessionId }: { sessionId?: string }): null {
  useReportViewingChat(sessionId);
  return null;
}

describe('useReportViewingChat', () => {
  const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(
    document,
    'visibilityState',
  );

  const setVisibility = (state: 'visible' | 'hidden') => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => state,
    });
  };

  beforeEach(() => {
    wsState.isConnected = true;
    wsState.send.mockReset();
    setViewedChatSession(null);
    setVisibility('visible');
  });

  afterEach(() => {
    setViewedChatSession(null);
    if (originalVisibilityDescriptor) {
      Object.defineProperty(
        document,
        'visibilityState',
        originalVisibilityDescriptor,
      );
    }
  });

  it('reports viewing_session when visible and connected', () => {
    render(createElement(Harness, { sessionId: 'sess-1' }));

    expect(getViewedChatSession()).toBe('sess-1');
    expect(wsState.send).toHaveBeenCalledTimes(1);
    expect(wsState.send).toHaveBeenCalledWith({
      type: 'viewing_session',
      viewingSessionId: 'sess-1',
    });
  });

  it('clears on hidden and reports again when visible', () => {
    render(createElement(Harness, { sessionId: 'sess-1' }));
    wsState.send.mockClear();

    setVisibility('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(getViewedChatSession()).toBeNull();
    expect(wsState.send).toHaveBeenCalledTimes(1);
    expect(wsState.send).toHaveBeenCalledWith({
      type: 'viewing_session',
      viewingSessionId: null,
    });

    wsState.send.mockClear();
    setVisibility('visible');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(getViewedChatSession()).toBe('sess-1');
    expect(wsState.send).toHaveBeenCalledTimes(1);
    expect(wsState.send).toHaveBeenCalledWith({
      type: 'viewing_session',
      viewingSessionId: 'sess-1',
    });
  });

  it('clears and sends null on unmount', () => {
    const { unmount } = render(createElement(Harness, { sessionId: 'sess-1' }));
    wsState.send.mockClear();

    unmount();

    expect(getViewedChatSession()).toBeNull();
    expect(wsState.send).toHaveBeenCalledTimes(1);
    expect(wsState.send).toHaveBeenCalledWith({
      type: 'viewing_session',
      viewingSessionId: null,
    });
  });

  it('clears local state without sending on unmount while disconnected', () => {
    wsState.isConnected = false;
    const { unmount } = render(createElement(Harness, { sessionId: 'sess-1' }));
    expect(getViewedChatSession()).toBe('sess-1');
    expect(wsState.send).not.toHaveBeenCalled();

    unmount();

    expect(getViewedChatSession()).toBeNull();
    expect(wsState.send).not.toHaveBeenCalled();
  });

  it('clears and sends null when sessionId changes to undefined', () => {
    const { rerender, unmount } = render(
      createElement(Harness, { sessionId: 'sess-1' }),
    );
    wsState.send.mockClear();

    rerender(createElement(Harness, { sessionId: undefined }));

    expect(getViewedChatSession()).toBeNull();
    expect(wsState.send).toHaveBeenCalledTimes(1);
    expect(wsState.send).toHaveBeenCalledWith({
      type: 'viewing_session',
      viewingSessionId: null,
    });

    wsState.send.mockClear();
    unmount();
    expect(wsState.send).not.toHaveBeenCalled();
  });

  it('sends again on reconnect (isConnected false -> true)', () => {
    wsState.isConnected = false;
    const { rerender } = render(
      createElement(Harness, { sessionId: 'sess-1' }),
    );

    expect(getViewedChatSession()).toBe('sess-1');
    expect(wsState.send).not.toHaveBeenCalled();

    wsState.isConnected = true;
    rerender(createElement(Harness, { sessionId: 'sess-1' }));
    expect(wsState.send).toHaveBeenCalledTimes(1);
    expect(wsState.send).toHaveBeenCalledWith({
      type: 'viewing_session',
      viewingSessionId: 'sess-1',
    });

    wsState.send.mockClear();
    wsState.isConnected = false;
    rerender(createElement(Harness, { sessionId: 'sess-1' }));
    expect(getViewedChatSession()).toBe('sess-1');
    expect(wsState.send).not.toHaveBeenCalled();

    wsState.isConnected = true;
    rerender(createElement(Harness, { sessionId: 'sess-1' }));
    expect(wsState.send).toHaveBeenCalledTimes(1);
    expect(wsState.send).toHaveBeenCalledWith({
      type: 'viewing_session',
      viewingSessionId: 'sess-1',
    });
  });

  it('ends with B as the last message sent when switching from A to B', () => {
    const { rerender } = render(
      createElement(Harness, { sessionId: 'sess-a' }),
    );

    rerender(createElement(Harness, { sessionId: 'sess-b' }));

    expect(getViewedChatSession()).toBe('sess-b');
    expect(wsState.send).toHaveBeenLastCalledWith({
      type: 'viewing_session',
      viewingSessionId: 'sess-b',
    });
  });

  it('sends nothing when there never was a sessionId', () => {
    const { rerender, unmount } = render(
      createElement(Harness, { sessionId: undefined }),
    );

    setVisibility('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    setVisibility('visible');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    wsState.isConnected = false;
    rerender(createElement(Harness, { sessionId: undefined }));
    wsState.isConnected = true;
    rerender(createElement(Harness, { sessionId: undefined }));
    unmount();

    expect(getViewedChatSession()).toBeNull();
    expect(wsState.send).not.toHaveBeenCalled();
  });
});
