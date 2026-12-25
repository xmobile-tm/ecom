import dbClient from '@/lib/dbClient';
import { listingOrderBy } from '@/pages/api/product/listedProducts';
import { buildProductWhere } from '@/pages/api/product/productWhere';
import addCors from '@/pages/api/utils/addCors';
import withAuth, {
  AuthenticatedRequest,
} from '@/pages/api/utils/authMiddleware';
import { ChatProductRef, ResponseApi } from '@/pages/lib/types';
import { PRODUCT_REF_SELECT, toProductRef } from '@/ws-server/lib/chatRefs';
import { NextApiResponse } from 'next';

const filepath = 'src/pages/api/chat/products.page.ts';
const MAX_QUERY_LENGTH = 100;
const CHAT_PRODUCTS_LIMIT = 20;

async function handler(
  req: AuthenticatedRequest,
  res: NextApiResponse<ResponseApi<ChatProductRef[]>>,
) {
  addCors(res);

  if (req.method !== 'GET') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }

  const rawQ = req.query.q;
  if (typeof rawQ !== 'undefined' && typeof rawQ !== 'string') {
    return res
      .status(400)
      .json({ success: false, message: 'q must be a single string' });
  }

  const trimmedQ = typeof rawQ === 'string' ? rawQ.trim() : '';
  if (trimmedQ.length > MAX_QUERY_LENGTH) {
    return res.status(400).json({
      success: false,
      message: `q must be at most ${MAX_QUERY_LENGTH} characters`,
    });
  }

  try {
    const where = await buildProductWhere({
      searchKeyword: trimmedQ || undefined,
    });

    if (!where) {
      return res.status(200).json({ success: true, data: [] });
    }

    const products = await dbClient.product.findMany({
      where,
      orderBy: listingOrderBy(undefined),
      take: CHAT_PRODUCTS_LIMIT,
      select: PRODUCT_REF_SELECT,
    });

    return res
      .status(200)
      .json({ success: true, data: products.map(toProductRef) });
  } catch (error) {
    console.error(
      filepath,
      `Couldn't list chat products for q="${trimmedQ}". Error: ${error}`,
    );
    return res
      .status(500)
      .json({ success: false, message: 'Internal server error' });
  }
}

export default withAuth(handler);
