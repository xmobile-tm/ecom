import { countVisible } from '@/lib/secondHand/listings';
import addCors from '@/pages/api/utils/addCors';
import type { ResponseApi } from '@/pages/lib/types';
import type { NextApiRequest, NextApiResponse } from 'next';

const filepath = 'src/pages/api/second-hand/count.page.ts';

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
    const count = await countVisible();
    res.setHeader('Cache-Control', 'public, max-age=60');
    return res.status(200).json({ success: true, data: { count } });
  } catch (error) {
    console.error(filepath, error);
    return res
      .status(500)
      .json({ success: false, message: 'Internal server error' });
  }
}
