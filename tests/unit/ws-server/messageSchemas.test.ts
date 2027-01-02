import { UserRole } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import {
  GetMessagesSchema,
  MarkNotificationReadSchema,
  MessageSchema,
  ViewingSessionSchema,
} from '@/ws-server/messageSchemas';

describe('MessageSchema', () => {
  it('parses a valid chat payload', () => {
    const parsed = MessageSchema.parse({
      tempId: 't1',
      sessionId: 'sess-1',
      senderId: 'user-1',
      senderRole: UserRole.FREE,
      content: 'Hello',
      timestamp: new Date().toISOString(),
    });
    expect(parsed.sessionId).toBe('sess-1');
    expect(parsed.tempId).toBe('t1');
  });

  it('allows omitting tempId', () => {
    const parsed = MessageSchema.parse({
      sessionId: 's',
      senderId: 'u',
      senderRole: UserRole.ADMIN,
      content: 'x',
      timestamp: 't',
    });
    expect(parsed.tempId).toBeUndefined();
  });

  it('rejects content over 5000 chars', () => {
    const r = MessageSchema.safeParse({
      sessionId: 's',
      senderId: 'u',
      senderRole: UserRole.SUPERUSER,
      content: 'a'.repeat(5001),
      timestamp: 't',
    });
    expect(r.success).toBe(false);
  });

  it('rejects invalid senderRole', () => {
    const r = MessageSchema.safeParse({
      sessionId: 's',
      senderId: 'u',
      senderRole: 'GUEST',
      content: 'hi',
      timestamp: 't',
    });
    expect(r.success).toBe(false);
  });

  it('accepts optional replyToId, orderId and productId strings', () => {
    const parsed = MessageSchema.parse({
      sessionId: 's',
      senderId: 'u',
      senderRole: UserRole.FREE,
      content: 'hi',
      timestamp: 't',
      replyToId: 'msg-123',
      orderId: 'ord-456',
      productId: 'prod-789',
    });
    expect(parsed.replyToId).toBe('msg-123');
    expect(parsed.orderId).toBe('ord-456');
    expect(parsed.productId).toBe('prod-789');
  });

  it('allows omitting replyToId, orderId and productId', () => {
    const parsed = MessageSchema.parse({
      sessionId: 's',
      senderId: 'u',
      senderRole: UserRole.FREE,
      content: 'hi',
      timestamp: 't',
    });
    expect(parsed.replyToId).toBeUndefined();
    expect(parsed.orderId).toBeUndefined();
    expect(parsed.productId).toBeUndefined();
  });

  it('accepts null for replyToId, orderId and productId', () => {
    const parsed = MessageSchema.parse({
      sessionId: 's',
      senderId: 'u',
      senderRole: UserRole.FREE,
      content: 'hi',
      timestamp: 't',
      replyToId: null,
      orderId: null,
      productId: null,
    });
    expect(parsed.replyToId).toBeNull();
    expect(parsed.orderId).toBeNull();
    expect(parsed.productId).toBeNull();
  });

  it('rejects non-string or overlong replyToId, orderId and productId', () => {
    const base = {
      sessionId: 's',
      senderId: 'u',
      senderRole: UserRole.FREE,
      content: 'hi',
      timestamp: 't',
    };
    expect(MessageSchema.safeParse({ ...base, replyToId: 123 }).success).toBe(
      false,
    );
    expect(MessageSchema.safeParse({ ...base, orderId: 456 }).success).toBe(
      false,
    );
    expect(MessageSchema.safeParse({ ...base, productId: 789 }).success).toBe(
      false,
    );
    expect(MessageSchema.safeParse({ ...base, replyToId: {} }).success).toBe(
      false,
    );
    expect(MessageSchema.safeParse({ ...base, orderId: true }).success).toBe(
      false,
    );
    expect(MessageSchema.safeParse({ ...base, productId: [] }).success).toBe(
      false,
    );
    expect(
      MessageSchema.safeParse({ ...base, replyToId: 'a'.repeat(65) }).success,
    ).toBe(false);
    expect(
      MessageSchema.safeParse({ ...base, orderId: 'b'.repeat(65) }).success,
    ).toBe(false);
    expect(
      MessageSchema.safeParse({ ...base, productId: 'c'.repeat(65) }).success,
    ).toBe(false);
  });
});

describe('GetMessagesSchema', () => {
  it('requires type get_messages and sessionId', () => {
    expect(
      GetMessagesSchema.parse({
        type: 'get_messages',
        sessionId: 'abc',
      }).sessionId,
    ).toBe('abc');
  });

  it('rejects wrong literal type', () => {
    expect(
      GetMessagesSchema.safeParse({
        type: 'message',
        sessionId: 'x',
      }).success,
    ).toBe(false);
  });
});

describe('MarkNotificationReadSchema', () => {
  it('parses notification ids array', () => {
    const parsed = MarkNotificationReadSchema.parse({
      type: 'mark_notification_read',
      notificationIds: ['n1', 'n2'],
    });
    expect(parsed.notificationIds).toEqual(['n1', 'n2']);
  });
});

describe('ViewingSessionSchema', () => {
  it('accepts a session id string and null', () => {
    expect(
      ViewingSessionSchema.parse({
        type: 'viewing_session',
        viewingSessionId: 'sess-1',
      }).viewingSessionId,
    ).toBe('sess-1');

    expect(
      ViewingSessionSchema.parse({
        type: 'viewing_session',
        viewingSessionId: null,
      }).viewingSessionId,
    ).toBeNull();
  });

  it('rejects missing viewingSessionId and values over 128 chars', () => {
    expect(
      ViewingSessionSchema.safeParse({
        type: 'viewing_session',
      }).success,
    ).toBe(false);

    expect(
      ViewingSessionSchema.safeParse({
        type: 'viewing_session',
        viewingSessionId: 'a'.repeat(129),
      }).success,
    ).toBe(false);
  });
});
