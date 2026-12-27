import { isStaffGrade } from '@/lib/roles';
import type { ChatSession } from '@/pages/lib/types';

/**
 * Chats still waiting for a staff reply: open (PENDING or ACTIVE), the newest
 * message came from a customer, and `isRead` is not true on that message
 * (`isRead` on a customer's message means staff marked it as answered). A chat
 * with no messages yet is not counted.
 */
export function isChatUnanswered(session: ChatSession): boolean {
  if (session.status === 'CLOSED') return false;
  const last = session.messages?.[0];
  return last != null && !isStaffGrade(last.senderRole) && !last.isRead;
}

export function unansweredMessageId(session: ChatSession): string | undefined {
  if (!isChatUnanswered(session)) return undefined;
  const last = session.messages?.[0];
  return last?.messageId ?? last?.id;
}

export function countUnansweredChats(sessions: ChatSession[]): number {
  return sessions.filter(isChatUnanswered).length;
}
