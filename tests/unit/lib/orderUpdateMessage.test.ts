import type { UserOrderStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import {
  ORDER_UPDATE_TEMP_ID_PREFIX,
  orderUpdateStatus,
  orderUpdateTempId,
} from '@/lib/orderUpdateMessage';

const ALL_STATUSES: UserOrderStatus[] = [
  'PENDING',
  'IN_PROGRESS',
  'ON_THE_WAY',
  'COMPLETED',
  'USER_CANCELLED',
  'ADMIN_CANCELLED',
];

describe('orderUpdateMessage', () => {
  it('builds tempId with prefix, status and unique suffix', () => {
    expect(ORDER_UPDATE_TEMP_ID_PREFIX).toBe('order-update:');
    expect(orderUpdateTempId('ON_THE_WAY', 'abc-123')).toBe(
      'order-update:ON_THE_WAY:abc-123',
    );
  });

  it('recognizes all 6 known order statuses for staff senders', () => {
    ALL_STATUSES.forEach((status) => {
      const tempId = orderUpdateTempId(status, 'u1');
      expect(orderUpdateStatus({ tempId, senderRole: 'ADMIN' })).toBe(status);
      expect(orderUpdateStatus({ tempId, senderRole: 'SUPERUSER' })).toBe(
        status,
      );
    });
  });

  it('allows colons inside the unique suffix', () => {
    expect(
      orderUpdateStatus({
        tempId: orderUpdateTempId('COMPLETED', 'part1:part2'),
        senderRole: 'ADMIN',
      }),
    ).toBe('COMPLETED');
  });

  it('returns null for FREE senders or missing senderRole', () => {
    const tempId = orderUpdateTempId('PENDING', 'u1');
    expect(orderUpdateStatus({ tempId, senderRole: 'FREE' })).toBeNull();
    expect(orderUpdateStatus({ tempId, senderRole: null })).toBeNull();
    expect(orderUpdateStatus({ tempId, senderRole: undefined })).toBeNull();
    expect(orderUpdateStatus({ tempId, senderRole: '' })).toBeNull();
    expect(orderUpdateStatus({ tempId })).toBeNull();
  });

  it('returns null for missing tempId, wrong prefix, unknown status, or malformed format', () => {
    expect(orderUpdateStatus({ tempId: null, senderRole: 'ADMIN' })).toBeNull();
    expect(
      orderUpdateStatus({ tempId: undefined, senderRole: 'ADMIN' }),
    ).toBeNull();
    expect(orderUpdateStatus({ tempId: '', senderRole: 'ADMIN' })).toBeNull();
    expect(
      orderUpdateStatus({ tempId: 'msg-123', senderRole: 'ADMIN' }),
    ).toBeNull();
    expect(
      orderUpdateStatus({
        tempId: 'order-update:UNKNOWN:u1',
        senderRole: 'ADMIN',
      }),
    ).toBeNull();
    expect(
      orderUpdateStatus({
        tempId: 'order-update:PENDING',
        senderRole: 'ADMIN',
      }),
    ).toBeNull();
    expect(
      orderUpdateStatus({
        tempId: 'order-update:PENDING:',
        senderRole: 'ADMIN',
      }),
    ).toBeNull();
    expect(
      orderUpdateStatus({
        tempId: 'order-update::u1',
        senderRole: 'ADMIN',
      }),
    ).toBeNull();
  });
});
