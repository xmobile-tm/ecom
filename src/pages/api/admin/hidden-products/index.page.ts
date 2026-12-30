import { getHiddenProductGroups } from '@/lib/hiddenProducts';
import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import { passStaffGate } from '@/pages/api/utils/staffAuth';
import { ResponseApi } from '@/pages/lib/types';
import { NextApiRequest, NextApiResponse } from 'next';

const filepath = 'src/pages/api/admin/hidden-products/index.page.ts';

// Staff and Helpers: the full list of products not shown to customers, in groups.
async function handler(req: NextApiRequest, res: NextApiResponse<ResponseApi>) {
  addCors(res);
  if (req.method !== 'GET') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }
  const { grade } = req as AuthenticatedRequest;
  if (
    !passStaffGate(req, res, grade, () =>
      res.status(403).json({ success: false, message: 'Forbidden' }),
    )
  ) {
    return undefined;
  }
  try {
    const data = await getHiddenProductGroups();
    return res.status(200).json({ success: true, data });
  } catch (error: any) {
    console.error(filepath, error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to load products',
    });
  }
}

export default withAuth(handler);
