import { Prisma } from '@prisma/client';

/** Use in `where` for storefront / public catalog queries. */
export const whereActiveProduct: Prisma.ProductWhereInput = { deletedAt: null };

/**
 * Products the storefront lists (home, catalog, search, favorites): active,
 * priced and with at least one image. One missing either stays reachable at its
 * own URL and in carts; it just isn't shown as a card until an admin fixes it.
 * `cachedPrice` is null or 0 when there is no price to show.
 */
export const whereListableProduct: Prisma.ProductWhereInput = {
  ...whereActiveProduct,
  imgUrls: { isEmpty: false },
  cachedPrice: { gt: 0 },
};

// In-stock first. `nulls: 'first'` is required: Postgres sorts ASC as NULLS
// LAST, which would bury every available product below the sold-out ones.
export const inStockFirst = {
  outOfStockAt: { sort: 'asc', nulls: 'first' },
} satisfies Prisma.ProductOrderByWithRelationInput;

export const byListingRank = {
  listingRank: { sort: 'asc', nulls: 'last' },
} satisfies Prisma.ProductOrderByWithRelationInput;

export const whereActiveCategory: Prisma.CategoryWhereInput = {
  deletedAt: null,
};

export const whereActiveBanner: Prisma.PromoBannerWhereInput = {
  deletedAt: null,
};
