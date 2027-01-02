import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';

import type { InAppNotification } from '@/pages/lib/types';
import type { AuthenticatedConnection } from '@/ws-server/lib/types';
import {
  isUserViewingSession,
  notifyUnlessReading,
  VIEWING_PUSH_DELAY_MS,
} from '@/ws-server/lib/viewing';

const { mockFindUnique } = vi.hoisted(() => ({ mockFindUnique: vi.fn() }));

vi.mock('@/lib/dbClient', () => ({
  default: { inAppNotification: { findUnique: mockFindUnique } },
}));

const makeConn = (
  userId: string,
  viewingSessionId?: string | null,
  readyState: number = WebSocket.OPEN,
) =>
  ({
    userId,
    viewingSessionId,
    readyState,
  }) as unknown as AuthenticatedConnection;

const makeNotification = (
  overrides: Partial<InAppNotification> = {},
): InAppNotification => ({
  id: 'notif-1',
  userId: 'user-1',
  sessionId: 'sess-1',
  type: 'CHAT_MESSAGE',
  title: 'New message',
  content: 'Hello',
  isRead: false,
  createdAt: new Date('2026-10-05T10:00:00Z'),
  updatedAt: new Date('2026-10-05T10:00:00Z'),
  ...overrides,
});

describe('isUserViewingSession', () => {
  it('returns true when an OPEN socket matches the session', () => {
    const connections = new Map<string, Set<AuthenticatedConnection>>([
      ['user-1', new Set([makeConn('user-1', 'sess-1', WebSocket.OPEN)])],
    ]);
    expect(isUserViewingSession(connections, 'user-1', 'sess-1')).toBe(true);
  });

  it('returns false when only a closed socket matches', () => {
    const connections = new Map<string, Set<AuthenticatedConnection>>([
      ['user-1', new Set([makeConn('user-1', 'sess-1', WebSocket.CLOSED)])],
    ]);
    expect(isUserViewingSession(connections, 'user-1', 'sess-1')).toBe(false);
  });
});

describe('notifyUnlessReading', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends at once when the user is not viewing', async () => {
    const connections = new Map<string, Set<AuthenticatedConnection>>();
    const send = vi.fn().mockResolvedValue(true);

    await notifyUnlessReading(connections, makeNotification(), send);

    expect(send).toHaveBeenCalledTimes(1);
    expect(mockFindUnique).not.toHaveBeenCalled();
  });

  it('sends at once when notification has no sessionId', async () => {
    const connections = new Map<string, Set<AuthenticatedConnection>>([
      ['user-1', new Set([makeConn('user-1', 'sess-1')])],
    ]);
    const send = vi.fn().mockResolvedValue(true);

    await notifyUnlessReading(
      connections,
      makeNotification({ sessionId: null }),
      send,
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(mockFindUnique).not.toHaveBeenCalled();
  });

  it('never sends when viewing and read before the delay', async () => {
    const connections = new Map<string, Set<AuthenticatedConnection>>([
      ['user-1', new Set([makeConn('user-1', 'sess-1')])],
    ]);
    const send = vi.fn().mockResolvedValue(true);
    mockFindUnique.mockResolvedValue({ isRead: true });

    const promise = notifyUnlessReading(connections, makeNotification(), send);
    expect(send).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(VIEWING_PUSH_DELAY_MS);
    await promise;

    expect(mockFindUnique).toHaveBeenCalledWith({
      where: { id: 'notif-1' },
      select: { isRead: true },
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('never sends when viewing and row is missing after the delay', async () => {
    const connections = new Map<string, Set<AuthenticatedConnection>>([
      ['user-1', new Set([makeConn('user-1', 'sess-1')])],
    ]);
    const send = vi.fn().mockResolvedValue(true);
    mockFindUnique.mockResolvedValue(null);

    const promise = notifyUnlessReading(connections, makeNotification(), send);
    await vi.advanceTimersByTimeAsync(VIEWING_PUSH_DELAY_MS);
    await promise;

    expect(send).not.toHaveBeenCalled();
  });

  it('sends once after the delay when viewing and still unread', async () => {
    const connections = new Map<string, Set<AuthenticatedConnection>>([
      ['user-1', new Set([makeConn('user-1', 'sess-1')])],
    ]);
    const send = vi.fn().mockResolvedValue(true);
    mockFindUnique.mockResolvedValue({ isRead: false });

    const promise = notifyUnlessReading(connections, makeNotification(), send);
    await vi.advanceTimersByTimeAsync(VIEWING_PUSH_DELAY_MS - 1);
    expect(send).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await promise;

    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends at once when viewing a different session', async () => {
    const connections = new Map<string, Set<AuthenticatedConnection>>([
      ['user-1', new Set([makeConn('user-1', 'sess-other')])],
    ]);
    const send = vi.fn().mockResolvedValue(true);

    await notifyUnlessReading(connections, makeNotification(), send);

    expect(send).toHaveBeenCalledTimes(1);
    expect(mockFindUnique).not.toHaveBeenCalled();
  });

  it('sends at once when only a closed socket has matching viewingSessionId', async () => {
    const connections = new Map<string, Set<AuthenticatedConnection>>([
      ['user-1', new Set([makeConn('user-1', 'sess-1', WebSocket.CLOSED)])],
    ]);
    const send = vi.fn().mockResolvedValue(true);

    await notifyUnlessReading(connections, makeNotification(), send);

    expect(send).toHaveBeenCalledTimes(1);
    expect(mockFindUnique).not.toHaveBeenCalled();
  });

  it('delays when a second socket is viewing the session', async () => {
    const connections = new Map<string, Set<AuthenticatedConnection>>([
      [
        'user-1',
        new Set([
          makeConn('user-1', null, WebSocket.OPEN),
          makeConn('user-1', 'sess-1', WebSocket.OPEN),
        ]),
      ],
    ]);
    const send = vi.fn().mockResolvedValue(true);
    mockFindUnique.mockResolvedValue({ isRead: true });

    const promise = notifyUnlessReading(connections, makeNotification(), send);
    expect(send).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(VIEWING_PUSH_DELAY_MS);
    await promise;

    expect(mockFindUnique).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it('sends when the DB query throws', async () => {
    const connections = new Map<string, Set<AuthenticatedConnection>>([
      ['user-1', new Set([makeConn('user-1', 'sess-1')])],
    ]);
    const send = vi.fn().mockResolvedValue(true);
    mockFindUnique.mockRejectedValue(new Error('db down'));

    const promise = notifyUnlessReading(connections, makeNotification(), send);
    await vi.advanceTimersByTimeAsync(VIEWING_PUSH_DELAY_MS);
    await promise;

    expect(send).toHaveBeenCalledTimes(1);
  });
});
