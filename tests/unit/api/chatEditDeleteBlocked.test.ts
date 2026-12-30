import { UserRole } from '@prisma/client';
import type { NextApiRequest, NextApiResponse } from 'next';
import { createMocks } from 'node-mocks-http';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import messageHandler from '@/pages/api/chat/message.page';
import sessionHandler from '@/pages/api/chat/session.page';

const authState: { userId: string; grade: UserRole } = {
  userId: 'user-1',
  grade: UserRole.SUPERUSER,
};

const { mockDbClient, mockVerifySessionParticipant } = vi.hoisted(() => ({
  mockDbClient: {
    chatMessage: {
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    chatSession: {
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
  mockVerifySessionParticipant: vi.fn(),
}));

vi.mock('@/lib/dbClient', () => ({
  default: mockDbClient,
}));

vi.mock('@/pages/api/utils/authMiddleware', () => ({
  default:
    (handler: (req: any, res: any) => unknown) => (req: any, res: any) => {
      req.userId = authState.userId;
      req.grade = authState.grade;
      return handler(req, res);
    },
}));

vi.mock('@/ws-server/lib/utils', () => ({
  verifySessionParticipant: mockVerifySessionParticipant,
  createNotificationsForSessionRequest: vi.fn(),
  sendNotificationToWebSocketServer: vi.fn(),
}));

const ALL_ROLES = [UserRole.SUPERUSER, UserRole.ADMIN, UserRole.FREE] as const;

function expectNoDbWrites() {
  expect(mockDbClient.chatMessage.update).not.toHaveBeenCalled();
  expect(mockDbClient.chatMessage.updateMany).not.toHaveBeenCalled();
  expect(mockDbClient.chatMessage.delete).not.toHaveBeenCalled();
  expect(mockDbClient.chatMessage.deleteMany).not.toHaveBeenCalled();
  expect(mockDbClient.chatSession.update).not.toHaveBeenCalled();
  expect(mockDbClient.chatSession.updateMany).not.toHaveBeenCalled();
  expect(mockDbClient.chatSession.delete).not.toHaveBeenCalled();
  expect(mockDbClient.chatSession.deleteMany).not.toHaveBeenCalled();
}

describe('chat message edit/delete and session delete are turned off', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.userId = 'user-1';
    authState.grade = UserRole.SUPERUSER;
  });

  it.each(ALL_ROLES)(
    'returns 403 for %s on PATCH /api/chat/message with content and writes nothing',
    async (role) => {
      authState.grade = role;
      const { req, res } = createMocks({
        method: 'PATCH',
        url: '/api/chat/message',
        body: { messageId: 'msg-1', content: 'edited' },
      });

      await messageHandler(
        req as unknown as NextApiRequest,
        res as unknown as NextApiResponse,
      );

      expect(res._getStatusCode()).toBe(403);
      expect(res._getJSONData()).toEqual({
        success: false,
        message: 'Editing messages is turned off',
      });
      expectNoDbWrites();
    },
  );

  it.each(ALL_ROLES)(
    'returns 403 for %s on DELETE /api/chat/message and writes nothing',
    async (role) => {
      authState.grade = role;
      const { req, res } = createMocks({
        method: 'DELETE',
        url: '/api/chat/message',
        body: { messageId: 'msg-1' },
      });

      await messageHandler(
        req as unknown as NextApiRequest,
        res as unknown as NextApiResponse,
      );

      expect(res._getStatusCode()).toBe(403);
      expect(res._getJSONData()).toEqual({
        success: false,
        message: 'Deleting messages is turned off',
      });
      expectNoDbWrites();
    },
  );

  it.each(ALL_ROLES)(
    'returns 403 for %s on DELETE /api/chat/session and writes nothing',
    async (role) => {
      authState.grade = role;
      const { req, res } = createMocks({
        method: 'DELETE',
        url: '/api/chat/session',
        body: { sessionId: 'sess-1' },
      });

      await sessionHandler(
        req as unknown as NextApiRequest,
        res as unknown as NextApiResponse,
      );

      expect(res._getStatusCode()).toBe(403);
      expect(res._getJSONData()).toEqual({
        success: false,
        message: 'Deleting chats is turned off',
      });
      expectNoDbWrites();
    },
  );

  it('returns 400 when PATCH /api/chat/message omits isRead and content', async () => {
    const { req, res } = createMocks({
      method: 'PATCH',
      url: '/api/chat/message',
      body: { messageId: 'msg-1' },
    });

    await messageHandler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );

    expect(res._getStatusCode()).toBe(400);
    expect(res._getJSONData()).toEqual({
      success: false,
      message: 'isRead is required',
    });
    expectNoDbWrites();
  });

  it('still allows staff to update isRead via PATCH /api/chat/message', async () => {
    authState.userId = 'admin-1';
    authState.grade = UserRole.ADMIN;

    const existing = {
      id: 'msg-1',
      sessionId: 'sess-1',
      senderId: 'customer-1',
      senderRole: UserRole.FREE,
      content: 'hello',
      isRead: false,
    };
    const updated = { ...existing, isRead: true };

    mockDbClient.chatMessage.findUnique.mockResolvedValue(existing);
    mockVerifySessionParticipant.mockResolvedValue({ isParticipant: true });
    mockDbClient.chatMessage.update.mockResolvedValue(updated);

    const { req, res } = createMocks({
      method: 'PATCH',
      url: '/api/chat/message',
      body: { messageId: 'msg-1', isRead: true },
    });

    await messageHandler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );

    expect(res._getStatusCode()).toBe(200);
    expect(res._getJSONData()).toEqual({ success: true, data: updated });
    expect(mockDbClient.chatMessage.update).toHaveBeenCalledWith({
      where: { id: 'msg-1' },
      data: { isRead: true },
    });
  });
});
