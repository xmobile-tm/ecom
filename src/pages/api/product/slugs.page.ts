import { DIM, STORED } from '@/lib/analytics/metrics/stored';
import { localDay, shiftDay } from '@/lib/analytics/time';
import dbClient from '@/lib/dbClient';
import { whereActiveProduct } from '@/lib/prismaActiveScope';
import addCors from '@/pages/api/utils/addCors';
import { ResponseApi } from '@/pages/lib/types';
import { NextApiRequest, NextApiResponse } from 'next';

const filepath = 'src/pages/api/product/slugs.page.ts';
const VIEW_WINDOW_DAYS = 30;
const ZERO = BigInt(0);

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi<string[]>>,
) {
  addCors(res);

  if (req.method !== 'GET') {
    console.error(`${filepath}: Method not allowed`);
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }

  try {
    const today = localDay(new Date());
    const from = shiftDay(today, -(VIEW_WINDOW_DAYS - 1));

    const [products, viewTotals] = await Promise.all([
      dbClient.product.findMany({
        where: whereActiveProduct,
        select: { id: true, slug: true },
        orderBy: { id: 'asc' },
      }),
      dbClient.analyticsDaily.groupBy({
        by: ['dimensionValue'],
        where: {
          metric: STORED.productViews,
          dimension: DIM.product,
          day: {
            gte: new Date(`${from}T00:00:00Z`),
            lte: new Date(`${today}T00:00:00Z`),
          },
        },
        _sum: { value: true },
      }),
    ]);

    const viewsByProductId = new Map<string, bigint>();
    viewTotals.forEach((row) => {
      // eslint-disable-next-line no-underscore-dangle
      const total = row._sum.value;
      if (total != null) {
        viewsByProductId.set(row.dimensionValue, total);
      }
    });

    // Products are already in id ascending order and sort is stable, so ties
    // and never-viewed products stay ordered by id.
    products.sort((a, b) => {
      const viewsA = viewsByProductId.get(a.id) ?? ZERO;
      const viewsB = viewsByProductId.get(b.id) ?? ZERO;
      if (viewsA === viewsB) return 0;
      return viewsB > viewsA ? 1 : -1;
    });

    const slugs = products.map((p) => p.slug);
    return res.status(200).json({ success: true, data: slugs });
  } catch (error) {
    console.error(filepath, 'Error listing product ids:', error);
    return res.status(500).json({
      success: false,
      message: "Couldn't list product ids",
    });
  }
}
