import { isStaffGrade } from '@/lib/roles';
import type { ChatSession } from '@/pages/lib/types';

/**
 * Chats still waiting for a staff reply: open (PENDING or ACTIVE) and the
 * newest message came from a customer. A chat with no messages yet is not
 * counted: there is nothing to answer.
 */
export function isChatUnanswered(session: ChatSession): boolean {
  if (session.status === 'CLOSED') return false;
  const last = session.messages?.[0];
  return last != null && !isStaffGrade(last.senderRole);
}

export function countUnansweredChats(sessions: ChatSession[]): number {
  return sessions.filter(isChatUnanswered).length;
}
