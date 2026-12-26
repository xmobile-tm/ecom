/**
 * The one permanent chat between staff. It is an ordinary chat session with a
 * fixed id and no members, so the membership check keeps customers out.
 */
export const STAFF_GROUP_SESSION_ID = 'staff-group';

export function isStaffGroupSession(sessionId?: string | null): boolean {
  return sessionId === STAFF_GROUP_SESSION_ID;
}
