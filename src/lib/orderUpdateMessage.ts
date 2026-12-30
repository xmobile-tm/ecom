import type { UserOrderStatus } from '@prisma/client';

export const ORDER_UPDATE_TEMP_ID_PREFIX = 'order-update:';

const KNOWN_ORDER_STATUSES: ReadonlySet<string> = new Set<UserOrderStatus>([
  'PENDING',
  'IN_PROGRESS',
  'ON_THE_WAY',
  'COMPLETED',
  'USER_CANCELLED',
  'ADMIN_CANCELLED',
]);

export function orderUpdateTempId(
  status: UserOrderStatus,
  unique: string,
): string {
  return `${ORDER_UPDATE_TEMP_ID_PREFIX}${status}:${unique}`;
}

export function orderUpdateStatus(message: {
  tempId?: string | null;
  senderRole?: string | null;
}): UserOrderStatus | null {
  const { tempId, senderRole } = message;
  if (!tempId || !senderRole || senderRole === 'FREE') {
    return null;
  }
  if (!tempId.startsWith(ORDER_UPDATE_TEMP_ID_PREFIX)) {
    return null;
  }
  const rest = tempId.slice(ORDER_UPDATE_TEMP_ID_PREFIX.length);
  const sepIndex = rest.indexOf(':');
  if (sepIndex <= 0 || sepIndex === rest.length - 1) {
    return null;
  }
  const status = rest.slice(0, sepIndex);
  if (!KNOWN_ORDER_STATUSES.has(status)) {
    return null;
  }
  return status as UserOrderStatus;
}
