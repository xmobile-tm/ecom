import { isStaffGrade } from '@/lib/roles';
import { withParsedListingForm } from '@/lib/secondHand/listingForm';
import {
  getListingImgUrls,
  removeListing,
  updateListing,
} from '@/lib/secondHand/listings';
import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  type AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import type { ResponseApi } from '@/pages/lib/types';
import type { NextApiResponse } from 'next';

export const config = {
  api: {
    bodyParser: false,
  },
};

const filepath = 'src/pages/api/admin/second-hand/[id]/index.page.ts';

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

  const id = readId(req.query.id);

  if (req.method === 'PUT') {
    if (!id) {
      return res.status(404).json({ success: false, message: 'Not found' });
    }
    try {
      const existingImgUrls = await getListingImgUrls(id);
      if (!existingImgUrls) {
        return res.status(404).json({ success: false, message: 'Not found' });
      }
      const outcome = await withParsedListingForm(
        req,
        existingImgUrls,
        async ({ input, imgUrls, newlyStored }) =>
          updateListing(id, input, imgUrls, newlyStored),
      );
      if (outcome.ok === false) {
        return res
          .status(outcome.status)
          .json({ success: false, message: outcome.message });
      }
      return res.status(200).json({ success: true, data: outcome.data });
    } catch (error) {
      console.error(filepath, error);
      return res
        .status(500)
        .json({ success: false, message: 'Internal server error' });
    }
  }

  if (req.method === 'DELETE') {
    if (!id) {
      return res.status(404).json({ success: false, message: 'Not found' });
    }
    try {
      const removed = await removeListing(id);
      if (!removed) {
        return res.status(404).json({ success: false, message: 'Not found' });
      }
      return res.status(200).json({ success: true });
    } catch (error) {
      console.error(filepath, error);
      return res
        .status(500)
        .json({ success: false, message: 'Internal server error' });
    }
  }

  return res
    .status(405)
    .json({ success: false, message: 'Method not allowed' });
}

export default withAuth(handler);
