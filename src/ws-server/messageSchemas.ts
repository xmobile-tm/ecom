import { CHAT_REACTIONS } from '@/lib/chatReactions';
import { CHAT_MESSAGE_MAX_LENGTH } from '@/pages/lib/constants';
import { UserRole } from '@prisma/client';
import { z } from 'zod';

export const MessageSchema = z.object({
  tempId: z.string().optional(),
  sessionId: z.string(),
  senderId: z.string(),
  senderRole: z.enum([UserRole.ADMIN, UserRole.FREE, UserRole.SUPERUSER]),
  content: z.string().max(CHAT_MESSAGE_MAX_LENGTH),
  timestamp: z.string(),
  replyToId: z.string().max(64).nullable().optional(),
  orderId: z.string().max(64).nullable().optional(),
  productId: z.string().max(64).nullable().optional(),
});

export const GetMessagesSchema = z.object({
  type: z.literal('get_messages'),
  sessionId: z.string(),
  cursorId: z.string().optional(),
});

export const MarkNotificationReadSchema = z.object({
  type: z.literal('mark_notification_read'),
  notificationIds: z.array(z.string()),
});

export const ViewingSessionSchema = z.object({
  type: z.literal('viewing_session'),
  viewingSessionId: z.string().max(128).nullable(),
});

export const SessionUpdateSchema = z.object({
  type: z.literal('session_update'),
  sessionId: z.string().max(128),
});

export const TypingSchema = z.object({
  type: z.literal('typing'),
  sessionId: z.string().max(128),
});

export const MessagesSeenSchema = z.object({
  type: z.literal('messages_seen'),
  sessionId: z.string().max(128),
});

export const ReactSchema = z.object({
  type: z.literal('react'),
  messageId: z.string().max(64),
  emoji: z.enum(CHAT_REACTIONS).nullable(),
});

export const PinMessageSchema = z.object({
  type: z.literal('pin_message'),
  messageId: z.string().max(64).nullable(),
});

export const ForwardMessageSchema = z.object({
  type: z.literal('forward_message'),
  tempId: z.string().min(1).max(64),
  messageId: z.string().max(64),
  comment: z.string().max(1000),
});
