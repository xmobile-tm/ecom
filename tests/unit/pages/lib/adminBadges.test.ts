import {
  countUnansweredChats,
  isChatUnanswered,
  unansweredMessageId,
} from '@/pages/lib/adminBadges';
import type { ChatSession } from '@/pages/lib/types';
import { describe, expect, it } from 'vitest';

const session = (
  status: ChatSession['status'],
  senderRole?: 'FREE' | 'HELPER' | 'ADMIN' | 'SUPERUSER',
): ChatSession => ({
  id: `${status}-${senderRole}`,
  status,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  messages: senderRole ? [{ senderRole }] : [],
});

describe('unanswered chats', () => {
  it('counts open chats whose last message is from a customer', () => {
    expect(isChatUnanswered(session('PENDING', 'FREE'))).toBe(true);
    expect(isChatUnanswered(session('ACTIVE', 'FREE'))).toBe(true);
  });

  it('counts a HELPER as a customer', () => {
    expect(isChatUnanswered(session('ACTIVE', 'HELPER'))).toBe(true);
  });

  it('ignores answered, closed and empty chats', () => {
    expect(isChatUnanswered(session('ACTIVE', 'ADMIN'))).toBe(false);
    expect(isChatUnanswered(session('ACTIVE', 'SUPERUSER'))).toBe(false);
    expect(isChatUnanswered(session('CLOSED', 'FREE'))).toBe(false);
    expect(isChatUnanswered(session('PENDING'))).toBe(false);
  });

  it('totals a list', () => {
    expect(
      countUnansweredChats([
        session('ACTIVE', 'FREE'),
        session('PENDING', 'FREE'),
        session('ACTIVE', 'ADMIN'),
      ]),
    ).toBe(2);
  });

  it('treats a customer message with isRead true as answered', () => {
    const restSession: ChatSession = {
      ...session('ACTIVE', 'FREE'),
      messages: [{ id: 'm1', senderRole: 'FREE', isRead: true }],
    };
    const wsSession: ChatSession = {
      ...session('ACTIVE', 'FREE'),
      messages: [{ messageId: 'm1', senderRole: 'FREE', isRead: true }],
    };

    expect(isChatUnanswered(restSession)).toBe(false);
    expect(unansweredMessageId(restSession)).toBeUndefined();
    expect(isChatUnanswered(wsSession)).toBe(false);
    expect(unansweredMessageId(wsSession)).toBeUndefined();
  });

  it('returns the message id for unread customer messages from REST or socket', () => {
    const restUnread: ChatSession = {
      ...session('ACTIVE', 'FREE'),
      messages: [{ id: 'm2', senderRole: 'FREE', isRead: false }],
    };
    const wsUnread: ChatSession = {
      ...session('ACTIVE', 'FREE'),
      messages: [{ messageId: 'm3', senderRole: 'FREE' }],
    };

    expect(isChatUnanswered(restUnread)).toBe(true);
    expect(unansweredMessageId(restUnread)).toBe('m2');
    expect(isChatUnanswered(wsUnread)).toBe(true);
    expect(unansweredMessageId(wsUnread)).toBe('m3');
  });

  it('returns undefined id when closed', () => {
    const closed: ChatSession = {
      ...session('CLOSED', 'FREE'),
      messages: [{ id: 'm1', senderRole: 'FREE', isRead: false }],
    };

    expect(isChatUnanswered(closed)).toBe(false);
    expect(unansweredMessageId(closed)).toBeUndefined();
  });

  it('still counts an unread customer last message without an id as unanswered', () => {
    const noId: ChatSession = {
      ...session('ACTIVE', 'FREE'),
      messages: [{ senderRole: 'FREE' }],
    };

    expect(isChatUnanswered(noId)).toBe(true);
    expect(unansweredMessageId(noId)).toBeUndefined();
  });
});
