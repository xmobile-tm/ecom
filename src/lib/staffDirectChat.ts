import { isStaffGroupSession, STAFF_GROUP_SESSION_ID } from './staffGroupChat';

/**
 * One-to-one chats between two staff members. Like the staff group they are
 * ordinary chat sessions told apart by their id, which names both members, so
 * a pair always shares one chat. Only those two may read it: any query over
 * chat sessions has to leave other people's out.
 */
export const STAFF_DM_PREFIX = 'staff-dm:';

export function staffDmSessionId(userA: string, userB: string): string {
  return `${STAFF_DM_PREFIX}${[userA, userB].sort().join(':')}`;
}

export function isStaffDmSession(sessionId?: string | null): boolean {
  return Boolean(sessionId?.startsWith(STAFF_DM_PREFIX));
}

/** Chats customers never take part in: the staff group and one-to-one ones. */
export function isStaffOnlySession(sessionId?: string | null): boolean {
  return isStaffGroupSession(sessionId) || isStaffDmSession(sessionId);
}

/** Prisma filter for chats with customers only. */
export const customerChatWhere = {
  id: { not: STAFF_GROUP_SESSION_ID },
  NOT: { id: { startsWith: STAFF_DM_PREFIX } },
};
