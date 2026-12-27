import { describe, expect, it } from 'vitest';

import {
  type ChatRow,
  buildChatRows,
  formatChatDay,
  formatChatTime,
  messageDate,
} from '@/pages/lib/chatFormat';
import { ChatMessage } from '@/pages/lib/types';

type MessageRow = Extract<ChatRow, { kind: 'message' }>;

function isMessageRow(r: ChatRow): r is MessageRow {
  return r.kind === 'message';
}

function makeMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    type: 'message',
    sessionId: 's1',
    senderId: 'user-1',
    senderRole: 'FREE',
    content: 'hello',
    date: '2026-12-22T10:00:00Z',
    ...overrides,
  };
}

describe('messageDate', () => {
  it('resolves date from date, createdAt, timestamp, or updatedAt in order', () => {
    expect(
      messageDate(
        makeMessage({
          date: '2026-12-22T14:05:00Z',
          createdAt: '2026-12-21T00:00:00Z',
        }),
      ).toISOString(),
    ).toBe('2026-12-22T14:05:00.000Z');

    expect(
      messageDate(
        makeMessage({
          date: undefined,
          createdAt: '2026-12-21T08:30:00Z',
        }),
      ).toISOString(),
    ).toBe('2026-12-21T08:30:00.000Z');

    expect(
      messageDate(
        makeMessage({
          date: undefined,
          createdAt: undefined,
          timestamp: '2026-12-20T07:15:00Z',
        }),
      ).toISOString(),
    ).toBe('2026-12-20T07:15:00.000Z');

    expect(
      messageDate(
        makeMessage({
          date: undefined,
          createdAt: undefined,
          timestamp: undefined,
          updatedAt: '2026-12-19T06:00:00Z',
        }),
      ).toISOString(),
    ).toBe('2026-12-19T06:00:00.000Z');
  });
});

describe('formatChatTime', () => {
  it('formats 24-hour HH:mm for ru, tk, and ch in UTC', () => {
    const d = new Date('2026-12-22T14:05:00Z');
    expect(formatChatTime(d, 'ru')).toBe('14:05');
    expect(formatChatTime(d, 'tk')).toBe('14:05');
    expect(formatChatTime(d, 'ch')).toBe('14:05');
  });
});

describe('formatChatDay', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  const labels = { today: 'Today', yesterday: 'Yesterday' };

  it('returns today label for the same calendar day', () => {
    expect(
      formatChatDay(new Date('2026-12-22T00:01:00Z'), now, 'en', labels),
    ).toBe('Today');
  });

  it('returns yesterday label for the previous calendar day', () => {
    expect(
      formatChatDay(new Date('2026-12-21T23:59:00Z'), now, 'en', labels),
    ).toBe('Yesterday');
  });

  it('formats same-year dates in ru with Russian month name', () => {
    const result = formatChatDay(
      new Date('2026-12-01T10:00:00Z'),
      now,
      'ru',
      labels,
    );
    expect(result.toLowerCase()).toContain('декабр');
  });

  it('formats same-year dates in tk and ch using TK_MONTHS_SHORT', () => {
    const d = new Date('2026-12-01T10:00:00Z');
    expect(formatChatDay(d, now, 'tk', labels)).toBe('Dek 1');
    expect(formatChatDay(d, now, 'ch', labels)).toBe('Dek 1');
  });

  it('includes the year for dates in a different year', () => {
    const d = new Date('2025-12-01T10:00:00Z');
    expect(formatChatDay(d, now, 'tk', labels)).toBe('Dek 1, 2025');
    expect(formatChatDay(d, now, 'ch', labels)).toBe('Dek 1, 2025');
    expect(formatChatDay(d, now, 'ru', labels)).toContain('2025');
  });
});

describe('buildChatRows', () => {
  const now = new Date('2026-12-22T15:00:00Z');
  const labels = { today: 'Today', yesterday: 'Yesterday' };

  it('returns an empty array for an empty message list', () => {
    expect(
      buildChatRows([], {
        myId: 'user-1',
        isAdminView: false,
        now,
        locale: 'en',
        labels,
      }),
    ).toEqual([]);
  });

  it('inserts a day row before the first message and at each day change', () => {
    const rows = buildChatRows(
      [
        makeMessage({
          messageId: 'm1',
          date: '2026-12-21T10:00:00Z',
        }),
        makeMessage({
          messageId: 'm2',
          date: '2026-12-21T12:00:00Z',
        }),
        makeMessage({
          messageId: 'm3',
          date: '2026-12-22T09:00:00Z',
        }),
      ],
      {
        myId: 'user-1',
        isAdminView: false,
        now,
        locale: 'en',
        labels,
      },
    );

    expect(rows.map((r) => [r.kind, r.key])).toEqual([
      ['day', 'd-2026-12-21'],
      ['message', 'm1'],
      ['message', 'm2'],
      ['day', 'd-2026-12-22'],
      ['message', 'm3'],
    ]);
    expect(rows[0]).toEqual({
      kind: 'day',
      key: 'd-2026-12-21',
      label: 'Yesterday',
    });
    expect(rows[3]).toEqual({
      kind: 'day',
      key: 'd-2026-12-22',
      label: 'Today',
    });
  });

  it('computes isMe strictly from senderId === myId, never from role', () => {
    const rows = buildChatRows(
      [
        makeMessage({
          messageId: 'm1',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
        }),
        makeMessage({
          messageId: 'm2',
          senderId: 'admin-2',
          senderRole: 'ADMIN',
        }),
        makeMessage({
          messageId: 'm3',
          senderId: 'cust-1',
          senderRole: 'FREE',
        }),
      ],
      {
        myId: 'admin-1',
        isAdminView: true,
        now,
        locale: 'en',
        labels,
      },
    );

    const msgRows = rows.filter(isMessageRow);
    expect(msgRows.map((r) => r.isMe)).toEqual([true, false, false]);

    const noMyIdRows = buildChatRows(
      [
        makeMessage({
          messageId: 'm1',
          senderId: 'admin-1',
          senderRole: 'ADMIN',
        }),
      ],
      {
        myId: undefined,
        isAdminView: true,
        now,
        locale: 'en',
        labels,
      },
    );
    const noMyIdMsg = noMyIdRows.find((r) => r.kind === 'message');
    expect(noMyIdMsg && noMyIdMsg.kind === 'message' && noMyIdMsg.isMe).toBe(
      false,
    );
  });

  it('sets firstInRun and lastInRun only at the ends of a three-message run', () => {
    const rows = buildChatRows(
      [
        makeMessage({ messageId: 'm1', senderId: 'u1' }),
        makeMessage({ messageId: 'm2', senderId: 'u1' }),
        makeMessage({ messageId: 'm3', senderId: 'u1' }),
      ],
      {
        myId: 'u1',
        isAdminView: false,
        now,
        locale: 'en',
        labels,
      },
    );

    const msgRows = rows.filter(isMessageRow);
    expect(
      msgRows.map((r) => ({ first: r.firstInRun, last: r.lastInRun })),
    ).toEqual([
      { first: true, last: false },
      { first: false, last: false },
      { first: false, last: true },
    ]);
  });

  it('starts a new run when the same sender messages on the next day', () => {
    const rows = buildChatRows(
      [
        makeMessage({
          messageId: 'm1',
          senderId: 'u1',
          date: '2026-12-21T23:50:00Z',
        }),
        makeMessage({
          messageId: 'm2',
          senderId: 'u1',
          date: '2026-12-22T00:10:00Z',
        }),
      ],
      {
        myId: 'u1',
        isAdminView: false,
        now,
        locale: 'en',
        labels,
      },
    );

    const msgRows = rows.filter(isMessageRow);
    expect(
      msgRows.map((r) => ({ first: r.firstInRun, last: r.lastInRun })),
    ).toEqual([
      { first: true, last: true },
      { first: true, last: true },
    ]);
  });

  it('sets showSender only when isAdminView && !isMe && senderRole !== FREE && firstInRun', () => {
    const messages = [
      makeMessage({
        messageId: 'm1',
        senderId: 'admin-2',
        senderRole: 'ADMIN',
        senderName: 'Aman',
      }),
      makeMessage({
        messageId: 'm2',
        senderId: 'admin-2',
        senderRole: 'ADMIN',
        senderName: 'Aman',
      }),
      makeMessage({
        messageId: 'm3',
        senderId: 'admin-1',
        senderRole: 'ADMIN',
        senderName: 'Me',
      }),
      makeMessage({
        messageId: 'm4',
        senderId: 'cust-1',
        senderRole: 'FREE',
        senderName: 'Customer',
      }),
    ];

    const adminRows = buildChatRows(messages, {
      myId: 'admin-1',
      isAdminView: true,
      now,
      locale: 'en',
      labels,
    }).filter(isMessageRow);

    expect(adminRows.map((r) => r.showSender)).toEqual([
      true,
      false,
      false,
      false,
    ]);

    const customerRows = buildChatRows(messages, {
      myId: 'cust-1',
      isAdminView: false,
      now,
      locale: 'en',
      labels,
    }).filter(isMessageRow);

    expect(customerRows.map((r) => r.showSender)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it('keys message rows by tempId, then messageId, then index, so a row keeps its key when acked', () => {
    const rows = buildChatRows(
      [
        makeMessage({ messageId: 'm1', tempId: 't1' }),
        makeMessage({ messageId: undefined, tempId: 't2' }),
        makeMessage({ messageId: undefined, tempId: undefined }),
      ],
      {
        myId: 'user-1',
        isAdminView: false,
        now,
        locale: 'en',
        labels,
      },
    ).filter(isMessageRow);

    expect(rows.map((r) => r.key)).toEqual(['t1', 't2', 'm-2']);
  });

  it('sets outgoing for staff in admin view and for own messages in customer view', () => {
    const messages = [
      makeMessage({
        messageId: 'm1',
        senderId: 'cust-1',
        senderRole: 'FREE',
        senderName: 'Customer',
      }),
      makeMessage({
        messageId: 'm2',
        senderId: 'admin-1',
        senderRole: 'ADMIN',
        senderName: 'Me',
      }),
      makeMessage({
        messageId: 'm3',
        senderId: 'admin-2',
        senderRole: 'ADMIN',
        senderName: 'Aman',
      }),
    ];

    const adminRows = buildChatRows(messages, {
      myId: 'admin-1',
      isAdminView: true,
      now,
      locale: 'en',
      labels,
    }).filter(isMessageRow);

    expect(
      adminRows.map((r) => ({
        outgoing: r.outgoing,
        isMe: r.isMe,
        showSender: r.showSender,
      })),
    ).toEqual([
      { outgoing: false, isMe: false, showSender: false },
      { outgoing: true, isMe: true, showSender: false },
      { outgoing: true, isMe: false, showSender: true },
    ]);

    const customerRows = buildChatRows(messages, {
      myId: 'cust-1',
      isAdminView: false,
      now,
      locale: 'en',
      labels,
    }).filter(isMessageRow);

    expect(
      customerRows.map((r) => ({
        outgoing: r.outgoing,
        isMe: r.isMe,
      })),
    ).toEqual([
      { outgoing: true, isMe: true },
      { outgoing: false, isMe: false },
      { outgoing: false, isMe: false },
    ]);
  });

  it('aligns only own messages as outgoing in staff group chat while showing other staff names', () => {
    const messages = [
      makeMessage({
        messageId: 'm1',
        senderId: 'admin-1',
        senderRole: 'ADMIN',
        senderName: 'Me',
      }),
      makeMessage({
        messageId: 'm2',
        senderId: 'admin-2',
        senderRole: 'ADMIN',
        senderName: 'Aman',
      }),
      makeMessage({
        messageId: 'm3',
        senderId: 'admin-2',
        senderRole: 'ADMIN',
        senderName: 'Aman',
      }),
    ];

    const rows = buildChatRows(messages, {
      myId: 'admin-1',
      isAdminView: true,
      isStaffGroup: true,
      now,
      locale: 'en',
      labels,
    }).filter(isMessageRow);

    expect(
      rows.map((r) => ({
        outgoing: r.outgoing,
        isMe: r.isMe,
        showSender: r.showSender,
      })),
    ).toEqual([
      { outgoing: true, isMe: true, showSender: false },
      { outgoing: false, isMe: false, showSender: true },
      { outgoing: false, isMe: false, showSender: false },
    ]);
  });
});
