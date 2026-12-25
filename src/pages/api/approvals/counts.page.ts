import { approvalCounts, approvalViewer } from '@/lib/suggestions/view';
import addCors from '@/pages/api/utils/addCors';
import { requireSuggesterBearerAuth } from '@/pages/api/utils/staffAuth';
import type { ResponseApi } from '@/pages/lib/types';
import type { NextApiRequest, NextApiResponse } from 'next';

const filepath = 'src/pages/api/approvals/counts.page.ts';

// The red badge and the Overview box: two indexed counts, nothing refreshed.
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);
  if (req.method !== 'GET') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }
  try {
    const actor = await requireSuggesterBearerAuth(req, res);
    if (!actor) return undefined;
    const data = await approvalCounts(approvalViewer(actor));
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error(filepath, error);
    return res
      .status(500)
      .json({ success: false, message: 'Failed to load approvals' });
  }
}
