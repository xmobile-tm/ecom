import dbClient from '@/lib/dbClient';
import type {
  HiddenGroupReason,
  HiddenProductGroup,
} from '@/lib/adminOverviewTypes';
import { whereActiveProduct } from '@/lib/prismaActiveScope';
import { productThumbnailUrl } from '@/pages/lib/mediaUrls';
import { Prisma } from '@prisma/client';

/**
 * The single definition of "products not shown to customers".
 *
 * The storefront lists a product only when it is active, has an image and a
 * shown price (imgUrls not empty, cachedPrice > 0). Sold-out products are
 * their own group: they are not "hidden" for a missing photo or price, they
 * just are not in stock.
 */
export const noImageWhere: Prisma.ProductWhereInput = {
  ...whereActiveProduct,
  imgUrls: { isEmpty: true },
};
export const noPriceWhere: Prisma.ProductWhereInput = {
  ...whereActiveProduct,
  OR: [{ cachedPrice: null }, { cachedPrice: { lte: 0 } }],
};
export const outOfStockWhere: Prisma.ProductWhereInput = {
  ...whereActiveProduct,
  outOfStockAt: { not: null },
};

/** Missing photo or price, but still in stock. */
export const noImageInStockWhere: Prisma.ProductWhereInput = {
  ...noImageWhere,
  outOfStockAt: null,
};
export const noPriceInStockWhere: Prisma.ProductWhereInput = {
  ...noPriceWhere,
  outOfStockAt: null,
};

export const HIDDEN_GROUP_ORDER: HiddenGroupReason[] = [
  'noPrice',
  'noImage',
  'outOfStock',
];

const GROUP_WHERE: Record<HiddenGroupReason, Prisma.ProductWhereInput> = {
  noPrice: noPriceInStockWhere,
  noImage: noImageInStockWhere,
  outOfStock: outOfStockWhere,
};

const select = {
  id: true,
  slug: true,
  name: true,
  imgUrls: true,
  cachedPrice: true,
} as const;

type Row = Prisma.ProductGetPayload<{ select: typeof select }>;

export function toHiddenProduct(p: Row) {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    imageUrl: productThumbnailUrl(p.imgUrls[0]) ?? null,
    price: p.cachedPrice != null && p.cachedPrice > 0 ? p.cachedPrice : null,
  };
}

/** All three groups, in display order. Staff-only data: callers check auth. */
export async function getHiddenProductGroups(): Promise<HiddenProductGroup[]> {
  const rows = await Promise.all(
    HIDDEN_GROUP_ORDER.map((reason) =>
      dbClient.product.findMany({
        where: GROUP_WHERE[reason],
        select,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      }),
    ),
  );
  return HIDDEN_GROUP_ORDER.map((reason, i) => ({
    reason,
    count: rows[i].length,
    items: rows[i].map(toHiddenProduct),
  }));
}
