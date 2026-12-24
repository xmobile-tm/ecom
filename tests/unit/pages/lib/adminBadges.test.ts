import {
  countUnansweredChats,
  isChatUnanswered,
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
});
