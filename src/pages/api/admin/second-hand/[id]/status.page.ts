import { isStaffGrade } from '@/lib/roles';
import {
  setListingStatus,
  type ListingStatusAction,
} from '@/lib/secondHand/listings';
import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  type AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import type { ResponseApi } from '@/pages/lib/types';
import type { NextApiResponse } from 'next';

const filepath = 'src/pages/api/admin/second-hand/[id]/status.page.ts';
const VALID_ACTIONS = new Set<string>(['sold', 'activate', 'renew']);

function readId(value: string | string[] | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

async function handler(
  req: AuthenticatedRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);

  if (!isStaffGrade(req.grade)) {
    return res.status(403).json({ success: false, message: 'Forbidden' });
  }

  if (req.method !== 'PATCH') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }

  const id = readId(req.query.id);
  if (!id) {
    return res.status(404).json({ success: false, message: 'Not found' });
  }

  const action = req.body?.action;
  if (typeof action !== 'string' || !VALID_ACTIONS.has(action)) {
    return res.status(400).json({ success: false, message: 'Invalid action' });
  }

  try {
    const result = await setListingStatus(id, action as ListingStatusAction);
    if (result.ok === false) {
      return res
        .status(result.status)
        .json({ success: false, message: result.message });
    }
    return res.status(200).json({ success: true, data: result.data });
  } catch (error) {
    console.error(filepath, error);
    return res
      .status(500)
      .json({ success: false, message: 'Internal server error' });
  }
}

export default withAuth(handler);
