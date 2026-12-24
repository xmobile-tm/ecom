// @vitest-environment jsdom

import {
  setPendingChatOrder,
  takePendingChatOrder,
} from '@/pages/lib/pendingChatOrder';
import type { ChatOrderRef } from '@/pages/lib/types';
import { beforeEach, describe, expect, it } from 'vitest';

const orderA: ChatOrderRef = {
  id: 'ord-1',
  orderNumber: '1001',
  status: 'PENDING',
  totalPrice: '250.00',
  createdAt: '2026-12-20T10:00:00.000Z',
  productNames: [JSON.stringify({ en: 'Phone A' })],
};

const orderB: ChatOrderRef = {
  id: 'ord-2',
  orderNumber: '1002',
  status: 'IN_PROGRESS',
  totalPrice: '500.00',
  createdAt: '2026-12-21T10:00:00.000Z',
  productNames: [JSON.stringify({ en: 'Phone B' })],
};

describe('pendingChatOrder', () => {
  beforeEach(() => {
    takePendingChatOrder('s1');
    takePendingChatOrder('s2');
  });

  it('returns null when nothing is pending', () => {
    expect(takePendingChatOrder('s1')).toBeNull();
  });

  it('returns the pending order once for the matching session and then clears it', () => {
    setPendingChatOrder('s1', orderA);

    expect(takePendingChatOrder('s1')).toEqual(orderA);
    expect(takePendingChatOrder('s1')).toBeNull();
  });

  it('returns null for another session id and keeps the pending order intact', () => {
    setPendingChatOrder('s1', orderA);

    expect(takePendingChatOrder('s2')).toBeNull();
    expect(takePendingChatOrder('s1')).toEqual(orderA);
    expect(takePendingChatOrder('s1')).toBeNull();
  });

  it('overwrites an unconsumed pending order when set again', () => {
    setPendingChatOrder('s1', orderA);
    setPendingChatOrder('s2', orderB);

    expect(takePendingChatOrder('s1')).toBeNull();
    expect(takePendingChatOrder('s2')).toEqual(orderB);
  });
});
