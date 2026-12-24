import dbClient from '@/lib/dbClient';
import { isStaffGrade } from '@/lib/roles';
import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import { ResponseApi } from '@/pages/lib/types';
import { UserRole } from '@prisma/client';
import { NextApiResponse } from 'next';

const filepath = 'src/pages/api/chat/staff.page.ts';

async function handler(
  req: AuthenticatedRequest,
  res: NextApiResponse<ResponseApi<{ id: string; name: string }[]>>,
) {
  addCors(res);

  if (req.method !== 'GET') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }
  if (!isStaffGrade(req.grade)) {
    return res.status(404).json({ success: false, message: 'Not found' });
  }

  try {
    const data = await dbClient.user.findMany({
      where: {
        grade: { in: [UserRole.ADMIN, UserRole.SUPERUSER] },
        deletedAt: null,
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error(filepath, `Couldn't list staff. Error: ${error}`);
    return res
      .status(500)
      .json({ success: false, message: 'Internal server error' });
  }
}

export default withAuth(handler);
