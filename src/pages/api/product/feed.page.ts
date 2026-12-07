import { categorySiblingOrderBy } from '@/lib/categoryHierarchy';
import dbClient from '@/lib/dbClient';
import {
  buildFeedSegments,
  decodeFeedCursor,
  encodeFeedCursor,
  planFeedPage,
} from '@/lib/productFeed';
import { whereActiveCategory } from '@/lib/prismaActiveScope';
import {
  listingOrderBy,
  presentListedProducts,
} from '@/pages/api/product/listedProducts';
import { buildProductWhere, toArray } from '@/pages/api/product/productWhere';
import addCors from '@/pages/api/utils/addCors';
import { hasStaffBearer } from '@/pages/api/utils/staffAuth';
import {
  localeOptions,
  PRODUCTS_PER_PAGE,
  SORT_OPTIONS,
} from '@/pages/lib/constants';
import { ExtendedProduct, ResponseApi } from '@/pages/lib/types';
import { Prisma } from '@prisma/client';
import type { NextApiRequest, NextApiResponse } from 'next';

const filepath = 'src/pages/api/product/feed.page.ts';

/** Ids the caller has already shown (home's rows, the product on its page). */
export const FEED_MAX_EXCLUDED_IDS = 100;
const ID_PATTERN = /^[a-zA-Z0-9-]{1,64}$/;

export interface ProductFeedPage {
  products: ExtendedProduct[];
  /** Pass back as `cursor` for the next page; null once the catalog is used up. */
  nextCursor: string | null;
}

type Query = NextApiRequest['query'];

const one = (value: Query[string]): string | undefined =>
  Array.isArray(value) ? value[0] : value;

/**
 * GET /api/product/feed: one page of the endless "You might also like" feed
 * (issue #533). In-stock products only, walked outward from `anchorCategoryId`
 * (see buildFeedSegments), each segment in the listing's `sortBy` order.
 *
 * The narrowing filters a shopper picked (brandIds, colors, minPrice,
 * maxPrice, sale) carry over. The `x.*` params describe the list the feed
 * continues (`x.categoryIds`, `x.searchKeyword`, `x.sale`, `x.recommended`):
 * whatever that list matched is left out, so no card shows twice. `excludeIds`
 * leaves out cards shown some other way.
 */
export async function getFeedPage(
  query: Query,
  { includeImageless = false }: { includeImageless?: boolean } = {},
): Promise<{ resp: ResponseApi<ProductFeedPage>; status: number }> {
  const cursor = decodeFeedCursor(one(query.cursor));
  if (cursor == null) {
    return { resp: { success: false, message: 'Invalid cursor' }, status: 400 };
  }
  const excludeIds = toArray(query.excludeIds) ?? [];
  if (
    excludeIds.length > FEED_MAX_EXCLUDED_IDS ||
    excludeIds.some((id) => !ID_PATTERN.test(id))
  ) {
    return {
      resp: { success: false, message: 'Invalid excludeIds' },
      status: 400,
    };
  }
  const anchorCategoryId = one(query.anchorCategoryId);
  const locale = one(query.locale);
  const activeLocale =
    locale && localeOptions.includes(locale) ? locale : undefined;
  const sortBy = one(query.sortBy);

  const where = await buildProductWhere(
    {
      brandIds: query.brandIds,
      colors: query.colors,
      minPrice: one(query.minPrice),
      maxPrice: one(query.maxPrice),
      sale: one(query.sale) === '1' ? '1' : undefined,
      inStock: '1',
    },
    { includeImageless },
  );
  const empty: { resp: ResponseApi<ProductFeedPage>; status: number } = {
    resp: { success: true, data: { products: [], nextCursor: null } },
    status: 200,
  };
  if (where == null) return empty;

  const continued = {
    categoryIds: query['x.categoryIds'],
    searchKeyword: one(query['x.searchKeyword'])?.trim() || undefined,
    sale: one(query['x.sale']) === '1' ? '1' : undefined,
    recommended: one(query['x.recommended']) === '1' ? '1' : undefined,
  };
  const not: Prisma.ProductWhereInput[] = [];
  if (Object.values(continued).some((value) => value != null)) {
    const continuedWhere = await buildProductWhere(continued, {
      includeImageless,
    });
    // null: the continued list's categories are gone, so it matched nothing.
    if (continuedWhere != null) not.push(continuedWhere);
  }
  if (excludeIds.length > 0) not.push({ id: { in: excludeIds } });
  const feedWhere: Prisma.ProductWhereInput =
    not.length > 0 ? { AND: [where, { NOT: not }] } : where;

  const [categories, grouped] = await Promise.all([
    dbClient.category.findMany({
      where: whereActiveCategory,
      select: { id: true, predecessorId: true },
      orderBy: categorySiblingOrderBy,
    }),
    dbClient.product.groupBy({
      by: ['categoryId'],
      where: feedWhere,
      _count: true,
    }),
  ]);
  // eslint-disable-next-line no-underscore-dangle
  const countByCategory = new Map(grouped.map((g) => [g.categoryId, g._count]));
  const segments = buildFeedSegments(categories, anchorCategoryId);
  const segmentCounts = segments.map((ids) =>
    ids.reduce((sum, id) => sum + (countByCategory.get(id) ?? 0), 0),
  );

  const { slices, next } = planFeedPage(
    segmentCounts,
    cursor,
    PRODUCTS_PER_PAGE,
  );
  // The discount order exists only among products on sale; elsewhere the
  // feed falls back to the default order.
  const orderBy = listingOrderBy(
    sortBy === SORT_OPTIONS.DISCOUNT ? undefined : sortBy,
  );
  const rows = (
    await Promise.all(
      slices.map(({ segment, skip, take }) =>
        dbClient.product.findMany({
          where: {
            AND: [feedWhere, { categoryId: { in: segments[segment] } }],
          },
          orderBy: [...orderBy, { id: 'asc' }],
          skip,
          take,
          include: { brand: true },
        }),
      ),
    )
  ).flat();

  return {
    resp: {
      success: true,
      data: {
        products: await presentListedProducts(rows, activeLocale),
        nextCursor: next ? encodeFeedCursor(next) : null,
      },
    },
    status: 200,
  };
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi<ProductFeedPage>>,
) {
  addCors(res);
  if (req.method !== 'GET') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }
  try {
    // Staff also see products without images, as in the listing.
    const includeImageless = await hasStaffBearer(req);
    const { resp, status } = await getFeedPage(req.query, {
      includeImageless,
    });
    return res.status(status).json(resp);
  } catch (error) {
    console.error(filepath, error);
    return res
      .status(500)
      .json({ success: false, message: "Couldn't load the feed" });
  }
}
