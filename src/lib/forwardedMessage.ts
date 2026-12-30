import { ORDER_UPDATE_TEMP_ID_PREFIX } from './orderUpdateMessage';

/**
 * A customer's message a staff member sent on to the staff group. The tempId
 * names the customer chat it came from, so the group can link back to it.
 */
export const FORWARD_TEMP_ID_PREFIX = 'forward:';

export function forwardTempId(sessionId: string, unique: string): string {
  return `${FORWARD_TEMP_ID_PREFIX}${sessionId}:${unique}`;
}

export function forwardedFromSessionId(message: {
  tempId?: string | null;
  senderRole?: string | null;
}): string | null {
  const { tempId, senderRole } = message;
  if (!senderRole || senderRole === 'FREE') return null;
  if (!tempId?.startsWith(FORWARD_TEMP_ID_PREFIX)) return null;
  return tempId.slice(FORWARD_TEMP_ID_PREFIX.length).split(':')[0] || null;
}

/** tempIds with a meaning of their own; only the server may write them. */
export function isReservedTempId(tempId?: string | null): boolean {
  return Boolean(
    tempId?.startsWith(ORDER_UPDATE_TEMP_ID_PREFIX) ||
      tempId?.startsWith(FORWARD_TEMP_ID_PREFIX),
  );
}
