import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import { isStaff } from '@/pages/api/utils/staffAuth';
import { NextApiResponse } from 'next';

import dbClient from '@/lib/dbClient';
import { isStaffDmSession } from '@/lib/staffDirectChat';
import { CHAT_MESSAGE_MAX_LENGTH } from '@/pages/lib/constants';
import { ResponseApi } from '@/pages/lib/types';
import { verifySessionParticipant } from '@/ws-server/lib/utils';
import { ChatMessage } from '@prisma/client';

const filepath = 'src/pages/api/chat/message.page.ts';

async function handler(
  req: AuthenticatedRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);

  const { method } = req;
  if (method === 'PATCH') {
    try {
      const { isRead, content, messageId } = req.body ?? {};
      if (typeof messageId !== 'string' || messageId.trim() === '') {
        return res
          .status(400)
          .json({ success: false, message: 'messageId is required' });
      }

      const hasContent = typeof content !== 'undefined';
      const hasIsRead = typeof isRead !== 'undefined';

      if (
        hasContent &&
        (typeof content !== 'string' ||
          content.length < 1 ||
          content.length > CHAT_MESSAGE_MAX_LENGTH)
      ) {
        return res.status(400).json({
          success: false,
          message: `content must be a string of 1..${CHAT_MESSAGE_MAX_LENGTH} characters`,
        });
      }

      if (hasIsRead && typeof isRead !== 'boolean') {
        return res
          .status(400)
          .json({ success: false, message: 'isRead must be a boolean' });
      }

      if (!hasContent && !hasIsRead) {
        return res.status(400).json({
          success: false,
          message: 'At least one of content or isRead is required',
        });
      }

      const existing = await dbClient.chatMessage.findUnique({
        where: { id: messageId },
      });

      if (!existing) {
        return res
          .status(404)
          .json({ success: false, message: 'Message not found' });
      }

      // isRead on customer messages marks them answered for staff, so customers cannot set it.
      if (hasIsRead && existing.senderRole === 'FREE' && !isStaff(req.grade)) {
        return res.status(403).json({
          success: false,
          message:
            'Unauthorized: Only staff can change isRead on customer messages',
        });
      }

      if (hasContent) {
        if (existing.senderId !== req.userId) {
          return res.status(403).json({
            success: false,
            message: 'Unauthorized: Only the sender can edit message content',
          });
        }
      } else if (existing.senderId !== req.userId) {
        const { isParticipant } = await verifySessionParticipant(
          existing.sessionId,
          req.userId,
          req.grade,
        );
        if (!isParticipant) {
          return res.status(403).json({
            success: false,
            message: 'Unauthorized',
          });
        }
      }

      const data: Partial<ChatMessage> = {};
      if (hasIsRead) data.isRead = isRead;
      if (hasContent) {
        data.content = content;
        if (existing.senderRole === 'FREE') data.isRead = false;
      }

      const message = await dbClient.chatMessage.update({
        where: {
          id: messageId,
        },
        data,
      });

      return res.status(200).json({ success: true, data: message });
    } catch (error) {
      console.error(
        filepath,
        `Couldn't update the message; 
        message: ${req.body},
        Error: ${error}`,
      );
      return res.status(400).json({ success: false, message: error.message });
    }
  } else if (method === 'DELETE') {
    try {
      if (req.grade !== 'SUPERUSER') {
        return res.status(403).json({
          success: false,
          message: 'Unauthorized: Only superadmins can delete messages',
        });
      }

      const { messageId } = req.body;
      if (!messageId) {
        return res
          .status(400)
          .json({ success: false, message: 'messageId is required' });
      }

      const target = await dbClient.chatMessage.findUnique({
        where: { id: messageId },
        select: { sessionId: true },
      });
      if (target && isStaffDmSession(target.sessionId)) {
        const { isParticipant } = await verifySessionParticipant(
          target.sessionId,
          req.userId,
          req.grade,
        );
        if (!isParticipant) {
          return res
            .status(403)
            .json({ success: false, message: 'Unauthorized' });
        }
      }

      await dbClient.chatMessage.delete({
        where: { id: messageId },
      });

      return res
        .status(200)
        .json({ success: true, message: 'Message deleted successfully' });
    } catch (error) {
      console.error(
        filepath,
        `Couldn't delete the message; 
      messageId: ${req.body?.messageId},
      Error: ${error}`,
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
