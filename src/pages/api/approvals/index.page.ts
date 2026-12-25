import type { ApprovalKind, ApprovalTab } from '@/lib/suggestions/apiTypes';
import {
  APPROVAL_KINDS,
  APPROVAL_TABS,
  approvalList,
  approvalViewer,
  parseApprovalCursor,
} from '@/lib/suggestions/view';
import addCors from '@/pages/api/utils/addCors';
import { requireSuggesterBearerAuth } from '@/pages/api/utils/staffAuth';
import type { ResponseApi } from '@/pages/lib/types';
import type { NextApiRequest, NextApiResponse } from 'next';

const filepath = 'src/pages/api/approvals/index.page.ts';

// `?tab=waiting|outdated|history&kind=&author=&cursor=`: 20 cards at a time.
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

    const { tab = 'waiting', kind, author, cursor } = req.query;
    const after =
      typeof cursor === 'string' ? parseApprovalCursor(cursor) : undefined;
    if (
      !APPROVAL_TABS.includes(tab as ApprovalTab) ||
      (kind != null && !APPROVAL_KINDS.includes(kind as ApprovalKind)) ||
      (author != null && typeof author !== 'string') ||
      (cursor != null && !after)
    ) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid request' });
    }
    const data = await approvalList(approvalViewer(actor), {
      tab: tab as ApprovalTab,
      kind: kind as ApprovalKind | undefined,
      authorId: author as string | undefined,
      cursor: after ?? undefined,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error(filepath, error);
    return res
      .status(500)
      .json({ success: false, message: 'Failed to load approvals' });
  }
}
