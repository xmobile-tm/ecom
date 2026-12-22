import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import { ChatOrderRef, ResponseApi } from '@/pages/lib/types';
import { listSessionOrders } from '@/ws-server/lib/chatRefs';
import { verifySessionParticipant } from '@/ws-server/lib/utils';
import { NextApiResponse } from 'next';

const filepath = 'src/pages/api/chat/orders.page.ts';

async function handler(
  req: AuthenticatedRequest,
  res: NextApiResponse<ResponseApi<ChatOrderRef[]>>,
) {
  addCors(res);

  if (req.method !== 'GET') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }

  const { sessionId } = req.query;
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    return res
      .status(400)
      .json({ success: false, message: 'sessionId is required' });
  }

  try {
    const { session, isParticipant } = await verifySessionParticipant(
      sessionId,
      req.userId,
      req.grade,
    );

    if (!session || !isParticipant) {
      return res
        .status(404)
        .json({ success: false, message: 'Session not found' });
    }

    const orders = await listSessionOrders(session);
    return res.status(200).json({ success: true, data: orders });
  } catch (error) {
    console.error(
      filepath,
      `Couldn't list orders for sessionId: ${sessionId}. Error: ${error}`,
    );
    return res
      .status(500)
      .json({ success: false, message: 'Internal server error' });
  }
}

export default withAuth(handler);
