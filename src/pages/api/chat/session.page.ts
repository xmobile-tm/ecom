import { isStaffGrade } from '@/lib/roles';
import { customerChatWhere, isStaffOnlySession } from '@/lib/staffDirectChat';
import { trackServer } from '@/lib/analytics/server';
import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import { NextApiResponse } from 'next';

import dbClient from '@/lib/dbClient';
import { sendFCMWithCallbackFallback } from '@/lib/fcm/fcmService';
import {
  findOrCreateSessionForOrder,
  findOrCreateStaffDm,
  getStaffSessionById,
  listClosedStaffSessions,
  listOpenStaffSessions,
  MAX_SEARCH_QUERY_LENGTH,
  searchStaffSessions,
} from '@/pages/api/chat/services/sessionService';
import { ResponseApi } from '@/pages/lib/types';
import { ChatStatus } from '@prisma/client';
import {
  createNotificationsForSessionRequest,
  sendNotificationToWebSocketServer,
} from '@/ws-server/lib/utils';

const filepath = 'src/pages/api/chat/session.page.ts';

function isSingleQueryParam(
  value: string | string[] | undefined,
): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

async function handler(
  req: AuthenticatedRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);

  const { userId, grade, method } = req;

  if (method === 'GET') {
    try {
      if (isStaffGrade(grade)) {
        const { id, status, cursor, q } = req.query;

        if (
          !isSingleQueryParam(id) ||
          !isSingleQueryParam(status) ||
          !isSingleQueryParam(cursor) ||
          !isSingleQueryParam(q)
        ) {
          return res
            .status(400)
            .json({ success: false, message: 'Invalid query parameter' });
        }

        if (id !== undefined) {
          const sessions = await getStaffSessionById(id, userId);
          return res.status(200).json({ success: true, data: sessions });
        }

        if (q !== undefined) {
          const trimmed = q.trim();
          if (trimmed.length > MAX_SEARCH_QUERY_LENGTH) {
            return res
              .status(400)
              .json({ success: false, message: 'Search query too long' });
          }
          const result = await searchStaffSessions(trimmed, userId);
          return res.status(200).json({ success: true, data: result });
        }

        if (status !== undefined) {
          if (status !== 'CLOSED') {
            return res
              .status(400)
              .json({ success: false, message: 'Invalid status' });
          }
          const result = await listClosedStaffSessions(cursor);
          return res.status(200).json({ success: true, data: result });
        }

        const sessions = await listOpenStaffSessions(userId);
        return res.status(200).json({ success: true, data: sessions });
      }
      if (grade === 'FREE') {
        const userSessions = await dbClient.chatSession.findMany({
          where: {
            ...customerChatWhere,
            users: { some: { id: userId } },
            status: { in: ['PENDING', 'ACTIVE'] },
          },
          include: {
            users: {
              select: {
                id: true,
                name: true,
                grade: true,
              },
            },
          },
        });

        return res.status(200).json({ success: true, data: userSessions });
      }

      return res.status(403).json({ success: false, message: 'Unauthorized' });
    } catch (error) {
      console.error(
        filepath,
        `Couldn't find session with userId: ${userId}. Error: ${error}`,
      );
      return res.status(400).json({ success: false, message: error.message });
    }
  } else if (method === 'POST') {
    try {
      if (grade === 'FREE') {
        const existingSession = await dbClient.chatSession.findFirst({
          where: {
            ...customerChatWhere,
            users: { some: { id: userId } },
            status: { in: ['PENDING', 'ACTIVE'] },
          },
        });

        if (existingSession) {
          return res.status(409).json({
            success: false,
            message: 'User already has an active session',
            data: existingSession,
          });
        }

        const newSession = await dbClient.chatSession.create({
          data: {
            status: 'ACTIVE',
            users: {
              connect: {
                id: userId,
              },
            },
          },
        });
        trackServer(req, 'chat_started', {}, { userId });

        try {
          const notifications = await createNotificationsForSessionRequest(
            newSession.id,
          );
          const notificationPromises = notifications.map((notification) =>
            sendFCMWithCallbackFallback(
              notification.userId,
              notification,
              sendNotificationToWebSocketServer,
            ).catch((error) => {
              console.error(
                filepath,
                `Failed to send notification to user ${notification.userId}:`,
                error,
              );
            }),
          );
          await Promise.allSettled(notificationPromises);
        } catch (error) {
          console.error(
            filepath,
            'Failed to create/send notifications for session request:',
            error,
          );
        }

        return res.status(201).json({ success: true, data: newSession });
      }

      if (isStaffGrade(grade)) {
        const peerId = req.body?.peerId;
        if (typeof peerId === 'string' && peerId !== '') {
          const session = await findOrCreateStaffDm(userId, peerId);
          if (!session) {
            return res
              .status(404)
              .json({ success: false, message: 'Staff member not found' });
          }
          return res.status(200).json({ success: true, data: { session } });
        }

        const orderId = req.body?.orderId;
        if (typeof orderId !== 'string' || orderId.trim().length === 0) {
          return res.status(400).json({
            success: false,
            message: 'orderId is required',
          });
        }

        const result = await findOrCreateSessionForOrder(orderId.trim());
        if (result.ok === false) {
          return res
            .status(result.status)
            .json({ success: false, message: result.message });
        }

        return res
          .status(result.status)
          .json({ success: true, data: result.data });
      }

      return res.status(403).json({
        success: false,
        message: 'Unauthorized',
      });
    } catch (error) {
      console.error(
        filepath,
        `Couldn't create a session for a userId: ${userId}. Error: ${error}`,
      );
      return res.status(400).json({ success: false, message: error.message });
    }
  } else if (method === 'PATCH') {
    try {
      const {
        chatStatus,
        sessionId,
      }: { chatStatus: ChatStatus; sessionId: string } = req.body;

      if (isStaffOnlySession(sessionId)) {
        return res.status(403).json({
          success: false,
          message: 'Staff chats cannot be modified',
        });
      }

      const existingSession = await dbClient.chatSession.findUnique({
        where: { id: sessionId },
        include: { users: { select: { id: true } } },
      });

      if (!existingSession) {
        return res.status(404).json({
          success: false,
          message: 'Session not found',
        });
      }

      if (grade === 'FREE') {
        return res.status(403).json({
          success: false,
          message: 'Unauthorized: Only admins can change session status',
        });
      }

      const updateResult = await dbClient.chatSession.updateMany({
        where:
          chatStatus === 'CLOSED'
            ? { id: sessionId } // closing: always allow for UX
            : { id: sessionId, status: { not: 'CLOSED' } }, // reopening: block if closed
        data: {
          status: chatStatus,
        },
      });

      if (updateResult.count === 0) {
        return res.status(400).json({
          success: false,
          message: 'Cannot change status of a closed session',
        });
      }

      const updatedSession = await dbClient.chatSession.findUnique({
        where: { id: sessionId },
      });

      return res.status(200).json({ success: true, data: updatedSession });
    } catch (error) {
      console.error(
        filepath,
        `Couldn't update status of session`,
        `status: ${req.body?.chatStatus}, sessionId: ${req.body?.sessionId},`,
        `Error: ${error}`,
      );
      return res.status(400).json({ success: false, message: error.message });
    }
  } else if (method === 'DELETE') {
    try {
      const sessionId = req.body?.sessionId;
      if (isStaffOnlySession(sessionId)) {
        return res.status(403).json({
          success: false,
          message: 'Staff chats cannot be deleted',
        });
      }
      if (grade !== 'SUPERUSER') {
        return res
          .status(403)
          .json({ success: false, message: 'Unauthorized' });
      }
      await dbClient.chatSession.delete({
        where: {
          id: sessionId,
        },
      });

      return res.status(200).json({ success: true });
    } catch (error) {
      console.error(
        filepath,
        `Couldn't delete session. sessionId: ${req.body?.sessionId}. Error: ${error}`,
      );
      return res.status(400).json({ success: false, message: error.message });
    }
  } else {
    console.error(`${filepath}: Method not allowed`);
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }
}

export default withAuth(handler);
