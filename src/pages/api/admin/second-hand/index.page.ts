import { isStaffGrade } from '@/lib/roles';
import { withParsedListingForm } from '@/lib/secondHand/listingForm';
import {
  ADMIN_LIST_STATUSES,
  adminList,
  createListing,
  type AdminListingStatusFilter,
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

const filepath = 'src/pages/api/admin/second-hand/index.page.ts';
const VALID_STATUSES = new Set<string>(ADMIN_LIST_STATUSES);

function parseAdminStatus(
  value: string | string[] | undefined,
): AdminListingStatusFilter | undefined {
  if (typeof value !== 'string') return undefined;
  return VALID_STATUSES.has(value)
    ? (value as AdminListingStatusFilter)
    : undefined;
}

function parsePage(value: string | string[] | undefined): number {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return 1;
  const n = Number(value);
  return n >= 1 ? Math.min(n, 1000) : 1;
}

async function handler(
  req: AuthenticatedRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);

  if (!isStaffGrade(req.grade)) {
    return res.status(403).json({ success: false, message: 'Forbidden' });
  }

  if (req.method === 'GET') {
    try {
      const data = await adminList({
        status: parseAdminStatus(req.query.status),
        page: parsePage(req.query.page),
      });
      return res.status(200).json({ success: true, data });
    } catch (error) {
      console.error(filepath, error);
      return res
        .status(500)
        .json({ success: false, message: 'Internal server error' });
    }
  }

  if (req.method === 'POST') {
    try {
      const outcome = await withParsedListingForm(
        req,
        [],
        async ({ input, imgUrls }) => {
          const created = await createListing(
            input,
            imgUrls,
            req.userId ?? null,
          );
          return { ok: true, data: created };
        },
      );
      if (outcome.ok === false) {
        return res
          .status(outcome.status)
          .json({ success: false, message: outcome.message });
      }
      return res.status(201).json({ success: true, data: outcome.data });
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
