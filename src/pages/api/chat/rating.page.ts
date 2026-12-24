import dbClient from '@/lib/dbClient';
import { customerChatWhere } from '@/lib/staffDirectChat';
import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import { notOrderUpdateWhere } from '@/pages/api/chat/services/sessionService';
import { ResponseApi } from '@/pages/lib/types';
import { UserRole } from '@prisma/client';
import { NextApiResponse } from 'next';
import { z } from 'zod';

const filepath = 'src/pages/api/chat/rating.page.ts';
const ASK_WITHIN_MS = 7 * 24 * 60 * 60 * 1000;

const RatingSchema = z.object({
  sessionId: z.string().min(1).max(128),
  good: z.boolean(),
  comment: z.string().trim().max(1000).optional(),
});

/** Closed chats of this customer in which staff really answered. */
const rateableWhere = (userId: string) => ({
  ...customerChatWhere,
  status: 'CLOSED' as const,
  users: { some: { id: userId } },
  messages: {
    some: {
      AND: [notOrderUpdateWhere, { senderRole: { not: UserRole.FREE } }],
    },
  },
});

async function handler(
  req: AuthenticatedRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);
  const { userId, grade, method } = req;

  if (method !== 'GET' && method !== 'POST') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }
  if (grade !== 'FREE') {
    return res
      .status(403)
      .json({ success: false, message: 'Only customers rate chats' });
  }

  try {
    if (method === 'GET') {
      const last = await dbClient.chatSession.findFirst({
        where: {
          ...rateableWhere(userId),
          updatedAt: { gte: new Date(Date.now() - ASK_WITHIN_MS) },
        },
        orderBy: { updatedAt: 'desc' },
        select: { id: true, ratedAt: true },
      });
      return res.status(200).json({
        success: true,
        data: { sessionId: last && !last.ratedAt ? last.id : null },
      });
    }

    const input = RatingSchema.safeParse(req.body);
    if (!input.success) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid rating' });
    }
    const { sessionId, good, comment } = input.data;
    const session = await dbClient.chatSession.findFirst({
      where: { AND: [{ id: sessionId }, rateableWhere(userId)] },
      select: { updatedAt: true },
    });
    if (!session) {
      return res
        .status(404)
        .json({ success: false, message: 'Session not found' });
    }
    await dbClient.chatSession.update({
      where: { id: sessionId },
      data: {
        ratedGood: good,
        ratedAt: new Date(),
        ...(comment !== undefined ? { ratingComment: comment || null } : {}),
        // Closed chats are listed by updatedAt; a rating is not activity.
        updatedAt: session.updatedAt,
      },
    });
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error(filepath, `Chat rating failed. Error: ${error}`);
    return res
      .status(500)
      .json({ success: false, message: 'Internal server error' });
  }
}

export default withAuth(handler);
