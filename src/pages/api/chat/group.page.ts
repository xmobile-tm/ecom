import { isStaffGrade } from '@/lib/roles';
import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import { ChatGroupInfo, ResponseApi } from '@/pages/lib/types';
import { getStaffGroupInfo } from '@/ws-server/lib/chatRefs';
import { NextApiResponse } from 'next';

const filepath = 'src/pages/api/chat/group.page.ts';

async function handler(
  req: AuthenticatedRequest,
  res: NextApiResponse<ResponseApi<ChatGroupInfo>>,
) {
  addCors(res);

  if (req.method !== 'GET') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }

  if (!isStaffGrade(req.grade)) {
    return res
      .status(404)
      .json({ success: false, message: 'Session not found' });
  }

  try {
    const data = await getStaffGroupInfo();
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error(filepath, `Couldn't fetch staff group info. Error: ${error}`);
    return res
      .status(500)
      .json({ success: false, message: 'Internal server error' });
  }
}

export default withAuth(handler);
