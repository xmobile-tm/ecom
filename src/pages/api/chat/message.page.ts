import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import { isStaff } from '@/pages/api/utils/staffAuth';
import { NextApiResponse } from 'next';

import dbClient from '@/lib/dbClient';
import { ResponseApi } from '@/pages/lib/types';
import { verifySessionParticipant } from '@/ws-server/lib/utils';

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

      if (typeof content !== 'undefined') {
        return res.status(403).json({
          success: false,
          message: 'Editing messages is turned off',
        });
      }

      if (typeof isRead === 'undefined') {
        return res.status(400).json({
          success: false,
          message: 'isRead is required',
        });
      }

      if (typeof isRead !== 'boolean') {
        return res
          .status(400)
          .json({ success: false, message: 'isRead must be a boolean' });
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
      if (existing.senderRole === 'FREE' && !isStaff(req.grade)) {
        return res.status(403).json({
          success: false,
          message:
            'Unauthorized: Only staff can change isRead on customer messages',
        });
      }

      if (existing.senderId !== req.userId) {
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

      const message = await dbClient.chatMessage.update({
        where: {
          id: messageId,
        },
        data: { isRead },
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
    return res.status(403).json({
      success: false,
      message: 'Deleting messages is turned off',
    });
  } else {
    console.error(`${filepath}: Method not allowed`);
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }
}

export default withAuth(handler);
