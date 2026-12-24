import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import { passStaffGate } from '@/pages/api/utils/staffAuth';
import { ResponseApi } from '@/pages/lib/types';
import { NextApiRequest, NextApiResponse } from 'next';
import { getOverviewController } from './controllers/overviewController';
import { overviewQuerySchema } from './validators/overviewValidators';

const filepath = 'src/pages/api/admin/overview/index.page.ts';

// Staff and Helpers: one call for the Overview page's chats, orders, prices and
// hidden-products blocks.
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
    const query = overviewQuerySchema.parse(req.query);
    const { resp, status } = await getOverviewController(query);
    return res.status(status).json(resp);
  } catch (error: any) {
    if (error.name === 'ZodError') {
      return res.status(400).json({
        success: false,
        message: `Validation error: ${error.errors[0].message}`,
      });
    }
    console.error(filepath, error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to load overview',
    });
  }
}

export default withAuth(handler);
