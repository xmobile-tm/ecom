// Next.js API route support: https://nextjs.org/docs/api-routes/introduction
import dbClient from '@/lib/dbClient';
import {
  createPrice,
  deletePrice,
  getPrice,
  PriceEdit,
  PriceWriteResult,
  pricesWhere,
  updatePrices,
} from '@/lib/priceWrites';
import { isHelperGrade } from '@/lib/roles';
import {
  priceCreateRequest,
  priceDeleteRequest,
  priceEditRequest,
} from '@/lib/suggestions/requests';
import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import { sendForApproval } from '@/pages/api/utils/helperGate';
import { passStaffGate } from '@/pages/api/utils/staffAuth';
import { ResponseApi } from '@/pages/lib/types';
import type { NextApiRequest, NextApiResponse } from 'next';

// The write logic lives in `@/lib/priceWrites`, shared with the MCP tools.
// These stay importable from here for the routes and tests that use them.
export {
  getPrice,
  priceAssignmentError,
  priceRevalidationProductIds,
  pricesWhere,
} from '@/lib/priceWrites';

const filepath = 'src/pages/api/prices/index.page.ts';

async function answer(
  res: NextApiResponse<ResponseApi>,
  write: () => Promise<PriceWriteResult>,
) {
  try {
    const { status, body } = await write();
    return res.status(status).json(body);
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: (error as Error).message,
    });
  }
}

// One price by id. Public: product pages, the cart and checkout price their
// items with it, signed in or not.
async function sendPrice(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);
  try {
    const price = await getPrice(req.query.id as string);
    return res.status(200).json({ success: true, data: price });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: (error as Error).message,
    });
  }
}

// Everything else is staff only (a HELPER may read it too), reading the list
// included: it is the whole price table, dollar prices and all.
async function staffHandler(
  req: AuthenticatedRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);
  const { method, userId, grade } = req;

  // A HELPER's new prices, edits and deletions wait for approval.
  if (isHelperGrade(grade) && method === 'POST') {
    return sendForApproval(res, userId, () => priceCreateRequest(req.body));
  }
  if (isHelperGrade(grade) && method === 'PUT') {
    return sendForApproval(res, userId, () =>
      priceEditRequest(req.body, userId!),
    );
  }
  if (isHelperGrade(grade) && method === 'DELETE') {
    return sendForApproval(res, userId, () =>
      priceDeleteRequest(req.query.id, userId!),
    );
  }

  if (
    !passStaffGate(req, res, grade, () =>
      res.status(401).json({ success: false, message: 'Unauthorized' }),
    )
  ) {
    return undefined;
  }

  if (method === 'POST') {
    return answer(res, () => createPrice(userId, req.body, res));
  }
  if (method === 'GET') {
    try {
      const { searchKeyword, productId, unassigned, categoryId } = req.query;
      const where = pricesWhere({
        productId: productId as string | undefined,
        unassigned: unassigned as string | undefined,
        categoryId: categoryId as string | undefined,
        searchKeyword: searchKeyword as string | undefined,
      });

      const prices = await dbClient.prices.findMany({
        where,
        // The owning product travels with each row so the price table can label
        // and grey out taken prices without a second round-trip.
        include: { product: { select: { id: true, name: true } } },
        orderBy: { name: 'asc' },
      });
      return res.status(200).json({ success: true, data: prices });
    } catch (error) {
      console.error(error);
      return res.status(500).json({
        success: false,
        message: (error as Error).message,
      });
    }
  } else if (method === 'PUT') {
    const { pricePairs }: { pricePairs?: PriceEdit[] } = req.body ?? {};
    return answer(res, () => updatePrices(userId, pricePairs, res));
  } else if (method === 'DELETE') {
    const { id } = req.query;
    return answer(res, () =>
      deletePrice(userId, typeof id === 'string' ? id : null, res),
    );
  }

  console.error(`${filepath}: Method not allowed`);
  return res
    .status(405)
    .json({ success: false, message: 'Method not allowed' });
}

const withStaffAuth = withAuth(staffHandler);

export default function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi>,
) {
  return req.method === 'GET' && req.query.id != null
    ? sendPrice(req, res)
    : withStaffAuth(req, res);
}
