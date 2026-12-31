import type { ApprovalKind } from '@/lib/suggestions/apiTypes';
import {
  APPROVAL_KINDS,
  approvalItemList,
  approvalViewer,
} from '@/lib/suggestions/view';
import addCors from '@/pages/api/utils/addCors';
import { requireSuggesterBearerAuth } from '@/pages/api/utils/staffAuth';
import type { ResponseApi } from '@/pages/lib/types';
import type { NextApiRequest, NextApiResponse } from 'next';

const filepath = 'src/pages/api/approvals/item.page.ts';

// `?itemType=product|price|category|brand[&id=a,b]`: the waiting cards of the
// things on one edit screen (all of that kind without `id`).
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

    const { itemType, id = '' } = req.query;
    if (
      !APPROVAL_KINDS.includes(itemType as ApprovalKind) ||
      typeof id !== 'string'
    ) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid request' });
    }
    const data = await approvalItemList(
      approvalViewer(actor),
      itemType as ApprovalKind,
      id.split(',').filter(Boolean),
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error(filepath, error);
    return res
      .status(500)
      .json({ success: false, message: 'Failed to load approvals' });
  }
}
