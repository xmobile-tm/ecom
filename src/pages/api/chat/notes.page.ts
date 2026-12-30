import dbClient from '@/lib/dbClient';
import { isStaffGrade } from '@/lib/roles';
import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import { isSuperuser } from '@/pages/api/utils/staffAuth';
import { CustomerNoteInfo, ResponseApi } from '@/pages/lib/types';
import { NextApiResponse } from 'next';
import { z } from 'zod';

const filepath = 'src/pages/api/chat/notes.page.ts';
const NOTES_LIMIT = 100;

const CreateSchema = z.object({
  customerId: z.string().min(1).max(64),
  content: z.string().trim().min(1).max(1000),
});

const NOTE_SELECT = {
  id: true,
  content: true,
  createdAt: true,
  authorId: true,
  author: { select: { name: true } },
} as const;

const toInfo = (row: {
  id: string;
  content: string;
  createdAt: Date;
  authorId: string | null;
  author: { name: string } | null;
}): CustomerNoteInfo => ({
  id: row.id,
  content: row.content,
  createdAt: row.createdAt,
  authorId: row.authorId,
  authorName: row.author?.name ?? null,
});

async function handler(
  req: AuthenticatedRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);
  const { userId, grade, method } = req;

  // Customers must not learn that notes exist.
  if (!isStaffGrade(grade)) {
    return res.status(404).json({ success: false, message: 'Not found' });
  }

  try {
    if (method === 'GET') {
      const { customerId } = req.query;
      if (typeof customerId !== 'string' || !customerId) {
        return res
          .status(400)
          .json({ success: false, message: 'customerId is required' });
      }
      const rows = await dbClient.customerNote.findMany({
        where: { customerId },
        orderBy: { createdAt: 'desc' },
        take: NOTES_LIMIT,
        select: NOTE_SELECT,
      });
      return res.status(200).json({ success: true, data: rows.map(toInfo) });
    }

    if (method === 'POST') {
      const input = CreateSchema.safeParse(req.body);
      if (!input.success) {
        return res
          .status(400)
          .json({ success: false, message: 'Invalid note' });
      }
      const { customerId, content } = input.data;
      const customer = await dbClient.user.findUnique({
        where: { id: customerId },
        select: { grade: true },
      });
      if (customer?.grade !== 'FREE') {
        return res
          .status(404)
          .json({ success: false, message: 'Customer not found' });
      }
      const row = await dbClient.customerNote.create({
        data: { customerId, content, authorId: userId },
        select: NOTE_SELECT,
      });
      return res.status(201).json({ success: true, data: toInfo(row) });
    }

    if (method === 'DELETE') {
      const id = req.body?.id;
      if (typeof id !== 'string' || !id) {
        return res
          .status(400)
          .json({ success: false, message: 'id is required' });
      }
      const { count } = await dbClient.customerNote.deleteMany({
        where: { id, ...(isSuperuser(grade) ? {} : { authorId: userId }) },
      });
      return count > 0
        ? res.status(200).json({ success: true })
        : res.status(404).json({ success: false, message: 'Note not found' });
    }

    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  } catch (error) {
    console.error(filepath, `Customer notes failed. Error: ${error}`);
    return res
      .status(500)
      .json({ success: false, message: 'Internal server error' });
  }
}

export default withAuth(handler);
