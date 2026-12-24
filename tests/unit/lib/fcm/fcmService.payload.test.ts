import { NotificationType } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { createFCMNotificationPayload } from '@/lib/fcm/fcmService';

describe('createFCMNotificationPayload', () => {
  const base = {
    id: 'n1',
    type: NotificationType.CHAT_MESSAGE,
    title: 'Hi',
    content: 'Body text',
  };

  it('defaults click to /chat and title fallback', () => {
    const p = createFCMNotificationPayload(
      { ...base, sessionId: null },
      'https://app.example',
    );
    expect(p.title).toBe('Hi');
    expect(p.body).toBe('Body text');
    expect(p.data.click_action).toBe('https://app.example/chat');
  });

  it('adds sessionId to click_action for chat', () => {
    const p = createFCMNotificationPayload(
      { ...base, sessionId: 'sess-9' },
      'https://app.example',
    );
    expect(p.data.click_action).toBe(
      'https://app.example/chat?sessionId=sess-9',
    );
    expect(p.data.sessionId).toBe('sess-9');
  });

  it('routes order updates to /orders/:id', () => {
    const p = createFCMNotificationPayload(
      {
        id: 'n2',
        type: NotificationType.ORDER_STATUS_UPDATE,
        content: 'Status',
        orderId: 'ord-1',
      },
      'https://x.example',
    );
    expect(p.data.click_action).toBe('https://x.example/orders/ord-1');
    expect(p.data.orderId).toBe('ord-1');
  });
});

describe('createFCMNotificationPayload PRICE_STALENESS', () => {
  it('opens the update prices page', () => {
    const p = createFCMNotificationPayload(
      {
        id: 'n9',
        type: NotificationType.PRICE_STALENESS,
        title: 'T',
        content: 'C',
      },
      'https://app.example',
    );
    expect(p.data.click_action).toBe('https://app.example/admin/prices/update');
    expect(p.data.type).toBe('PRICE_STALENESS');
  });
});

describe('createFCMNotificationPayload TELEKOM_BALANCE', () => {
  it('opens the analytics page', () => {
    const p = createFCMNotificationPayload(
      {
        id: 'n10',
        type: NotificationType.TELEKOM_BALANCE,
        title: 'T',
        content: 'C',
      },
      'https://app.example',
    );
    expect(p.data.click_action).toBe('https://app.example/admin/analytics');
    expect(p.data.type).toBe('TELEKOM_BALANCE');
  });
});

describe('createFCMNotificationPayload staff chat link', () => {
  it('sends staff to /admin/chat?session=', () => {
    const p = createFCMNotificationPayload(
      {
        id: 'n5',
        type: NotificationType.CHAT_MESSAGE,
        content: 'Hi',
        sessionId: 'sess-1',
      },
      'https://app.example',
      true,
    );
    expect(p.data.click_action).toBe(
      'https://app.example/admin/chat?session=sess-1',
    );
  });
});
